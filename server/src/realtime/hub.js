// The sockets of this instance. Watching needs no login.
// A client that adds `v=2` also accepts a snapshot when it is far behind, and chat in batches;
// everyone else gets one message per ball and per chat line, as before.
import { WebSocketServer } from 'ws';
import { getMatch, ballsSince, wire } from '../core/store.js';
import { scorecardJson } from '../core/views.js';
import { clientIp } from '../client-ip.js';
import { memoryLimiter } from '../core/ratelimit.js';
import { sender } from './pressure.js';
import { config } from '../config.js';
import { sendDelay, socketsOpened, socketsRefused, socketsDropped } from '../metrics.js';

const send = sender({ ...config.ws, onDrop: () => socketsDropped.inc() });
const rooms = new Map(); // matchId -> Set<ws>
const chatWindows = new Map(); // matchId -> messages waiting for the current window to close

const openByAddress = new Map(); // address -> sockets open now, on this instance
const newSockets = memoryLimiter(config.limits.wsNewPerIp, 60_000);

const refuse = (socket, status, text, headers = '') => socket.end(`HTTP/1.1 ${status} ${text}\r\n${headers}Connection: close\r\n\r\n`);

export const viewers = () => [...rooms.values()].reduce((n, set) => n + set.size, 0);

export function broadcast(matchId, message) {
  if (message.type === 'chat') return chat(matchId, message);
  const waiting = chatWindows.get(matchId);
  if (waiting && message.type === 'chat_removed') chatWindows.set(matchId, waiting.filter((m) => m.id !== message.id));
  if (waiting && message.type === 'chat_reaction') {
    for (const queued of waiting) if (queued.id === message.id) queued.reactions = message.reactions;
  }
  const extra = message.type === 'chat_reaction' || message.type === 'leaderboard';
  const data = JSON.stringify(message); // serialised once for the whole room
  for (const ws of rooms.get(matchId) ?? []) send(ws, data, extra);
}

/** The first message of a quiet spell goes at once; a burst behind it goes out together. */
function chat(matchId, message) {
  const room = rooms.get(matchId) ?? [];
  const queue = chatWindows.get(matchId);
  const data = JSON.stringify(message);
  for (const ws of room) if (!queue || !ws.batches) send(ws, data, true);
  if (queue) {
    const { type, ...line } = message;
    queue.push(line);
    return;
  }
  chatWindows.set(matchId, []);
  setTimeout(flushChat, config.ws.chatBatchMs, matchId);
}

function flushChat(matchId) {
  const queue = chatWindows.get(matchId);
  if (!queue.length) return chatWindows.delete(matchId);
  chatWindows.set(matchId, []);
  setTimeout(flushChat, config.ws.chatBatchMs, matchId);
  const data = JSON.stringify({ type: 'chat_batch', messages: queue });
  for (const ws of rooms.get(matchId) ?? []) if (ws.batches) send(ws, data, true);
}

export function broadcastBall(matchId, ball) {
  const data = wire(ball);
  const room = rooms.get(matchId);
  if (!room?.size) return;
  for (const ws of room) {
    if (ball.seq <= ws.lastSeq) continue;
    ws.lastSeq = ball.seq;
    send(ws, data);
  }
  sendDelay.observe(Math.max(Date.now() - ball.ts, 0) / 1000);
}

export function attachHub(server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false });
  let draining = false;

  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      return socket.destroy();
    }
    const match = url.pathname === '/ws' && getMatch(url.searchParams.get('matchId'));
    if (!match) return refuse(socket, 404, 'Not Found');
    if (draining || wss.clients.size >= config.ws.maxConnections) {
      socketsRefused.inc({ reason: draining ? 'restarting' : 'full' });
      return refuse(socket, 503, 'Service Unavailable', 'Retry-After: 5\r\n');
    }
    const address = clientIp(req);
    if ((openByAddress.get(address) ?? 0) >= config.limits.wsOpenPerIp || newSockets(address)) {
      socketsRefused.inc({ reason: 'address' });
      return refuse(socket, 429, 'Too Many Requests');
    }
    const raw = url.searchParams.get('since');
    const since = raw === null || !/^\d+$/.test(raw) ? null : Number(raw);

    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.alive = true;
      ws.batches = url.searchParams.get('v') === '2';
      socketsOpened.inc({ reconnect: String(url.searchParams.get('r') === '1') });
      ws.on('pong', () => { ws.alive = true; });
      ws.on('error', () => ws.terminate());
      openByAddress.set(address, (openByAddress.get(address) ?? 0) + 1);
      ws.on('close', () => {
        rooms.get(match.id)?.delete(ws);
        const left = openByAddress.get(address) - 1;
        if (left) openByAddress.set(address, left);
        else openByAddress.delete(address);
      });

      // Catching up and joining happen in one synchronous block, so no live ball can slip
      // between them: everything missed is queued, in order, ahead of anything new.
      ws.lastSeq = since ?? match.lastSeq;
      if (since !== null) {
        if (ws.batches && match.lastSeq - since > config.ws.snapshotBehind) {
          ws.send(`{"type":"snapshot",${scorecardJson(match).slice(1)}`);
          ws.lastSeq = match.lastSeq;
        } else {
          for (const ball of ballsSince(match, since)) {
            ws.send(wire(ball));
            ws.lastSeq = ball.seq;
          }
        }
      }
      if (!rooms.has(match.id)) rooms.set(match.id, new Set());
      rooms.get(match.id).add(ws);
      send(ws, JSON.stringify({ type: 'ready', matchId: match.id, lastSeq: match.lastSeq }));
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) { ws.terminate(); continue; }
      ws.alive = false;
      ws.ping();
    }
  }, 25_000);

  /**
   * Closes every socket, a slice at a time over `ms`, so a restart does not bring every fan
   * back in the same second. New ones are refused from the start.
   */
  return async function drain(ms) {
    draining = true;
    clearInterval(heartbeat);
    const leaving = [...wss.clients];
    const slice = Math.ceil(leaving.length / Math.max(ms / 100, 1));
    for (let i = 0; i < leaving.length; i += slice) {
      if (i) await new Promise((resolve) => setTimeout(resolve, 100));
      for (const ws of leaving.slice(i, i + slice)) ws.close(1012, 'server restarting');
    }
    // The last close messages need a moment to leave before the process does.
    for (let i = 0; i < 20 && wss.clients.size; i++) await new Promise((resolve) => setTimeout(resolve, 50));
    wss.close();
  };
}
