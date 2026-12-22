import { WebSocketServer } from 'ws';
import { getMatch, ballsSince, wire } from '../core/store.js';
import { clientIp } from '../client-ip.js';
import { memoryLimiter } from '../core/ratelimit.js';
import { config } from '../config.js';

const MAX_BUFFERED = 4_000_000; // a full replay is under 1 MB // bytes queued before a client counts as too slow
const rooms = new Map(); // matchId -> Set<ws>

const openByAddress = new Map(); // address -> sockets open now, on this instance
const newSockets = memoryLimiter(config.limits.wsNewPerIp, 60_000);

const refuse = (socket, status, text) => socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\n\r\n`);

export const viewers = () => [...rooms.values()].reduce((n, set) => n + set.size, 0);

function send(ws, data) {
  if (ws.readyState !== ws.OPEN) return;
  if (ws.bufferedAmount > MAX_BUFFERED) return ws.terminate(); // it will reconnect and replay
  ws.send(data);
}

export function broadcast(matchId, message) {
  const data = JSON.stringify(message); // serialised once for the whole room
  for (const ws of rooms.get(matchId) ?? []) send(ws, data);
}

export function broadcastBall(matchId, ball) {
  const data = wire(ball);
  for (const ws of rooms.get(matchId) ?? []) {
    if (ball.seq <= ws.lastSeq) continue;
    ws.lastSeq = ball.seq;
    send(ws, data);
  }
}

export function attachHub(server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false });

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
    const address = clientIp(req);
    if ((openByAddress.get(address) ?? 0) >= config.limits.wsOpenPerIp || newSockets(address)) {
      return refuse(socket, 429, 'Too Many Requests');
    }
    const raw = url.searchParams.get('since');
    const since = raw === null || !/^\d+$/.test(raw) ? null : Number(raw);

    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.alive = true;
      ws.on('pong', () => { ws.alive = true; });
      ws.on('error', () => ws.terminate());
      openByAddress.set(address, (openByAddress.get(address) ?? 0) + 1);
      ws.on('close', () => {
        rooms.get(match.id)?.delete(ws);
        const left = openByAddress.get(address) - 1;
        if (left) openByAddress.set(address, left);
        else openByAddress.delete(address);
      });

      // Replay and join happen in one synchronous block, so no live ball can slip between
      // them: everything missed is queued, in order, ahead of anything new.
      ws.lastSeq = since ?? match.lastSeq;
      if (since !== null) {
        for (const ball of ballsSince(match, since)) {
          ws.send(wire(ball));
          ws.lastSeq = ball.seq;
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

  return () => {
    clearInterval(heartbeat);
    for (const ws of wss.clients) ws.close(1012, 'server restarting');
    wss.close();
  };
}
