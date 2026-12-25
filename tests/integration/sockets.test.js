import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import WebSocket from 'ws';
import { freshDb, dropDb } from '../helpers/db.js';
import { startServer, waitFor } from '../helpers/server.js';

const url = await freshDb('sockets');
process.env.DATABASE_URL = url;
const server = await startServer(url, { SIM_ENABLED: 'false', WS_MAX_CONNECTIONS: '8', WS_CHAT_BATCH_MS: '1000' });
const { attachHub } = await import('../../server/src/realtime/hub.js');
const { ensureMatch } = await import('../../server/src/core/store.js');
const { closePools } = await import('../../server/src/db/pool.js');
after(async () => {
  await server.stop();
  await closePools();
  await dropDb('sockets');
});

const admin = await server.adminToken();
const simulate = (count) => server.call('/api/matches/demo/simulate', { token: admin, body: { count } });
const lastSeq = async () => (await server.call('/api/matches/demo')).body.match.lastSeq;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 5; i++) await simulate(36); // more history than the snapshot threshold

/** A socket that keeps what it is sent. Resolves once "ready". */
async function open(query = '', base = server.base) {
  const messages = [];
  const ws = new WebSocket(`${base.replace('http', 'ws')}/ws?matchId=demo${query}`);
  const closed = new Promise((resolve) => ws.on('close', (code) => resolve({ code, at: Date.now() })));
  await new Promise((resolve, reject) => {
    ws.on('message', (raw) => {
      const message = JSON.parse(raw);
      messages.push(message);
      if (message.type === 'ready') resolve();
    });
    ws.on('unexpected-response', (_req, res) => reject(Object.assign(new Error('refused'), { status: res.statusCode })));
    ws.on('error', reject);
  });
  return { ws, messages, closed, of: (type) => messages.filter((m) => m.type === type) };
}
const close = async (...sockets) => {
  sockets.forEach((s) => s.ws.close());
  await Promise.all(sockets.map((s) => s.closed));
  await sleep(50);
};
const seqs = (socket) => socket.of('ball').map((m) => m.seq);
const contiguous = (list, from) => assert.deepEqual(list, list.map((_, i) => from + i));

test('a client that does not ask for snapshots is sent every ball, however far behind', async () => {
  const end = await lastSeq();
  assert.ok(end > 150);
  const old = await open('&since=0');
  assert.equal(seqs(old).length, end);
  contiguous(seqs(old), 1);
  assert.equal(old.of('snapshot').length, 0);
  await close(old);
});

test('one that does gets a single snapshot, then balls from there on', async () => {
  const end = await lastSeq();
  const fan = await open('&since=0&v=2');
  assert.deepEqual(fan.messages.map((m) => m.type), ['snapshot', 'ready']);
  const [snapshot] = fan.of('snapshot');
  assert.equal(snapshot.lastSeq, end);
  assert.ok(snapshot.state.innings.length && snapshot.match.id === 'demo' && snapshot.recentBalls.length);
  await simulate(2);
  await waitFor(() => fan.of('ball').length >= 2);
  contiguous(seqs(fan), end + 1);
  await close(fan);
});

test('a little behind, it is sent the balls it missed', async () => {
  const end = await lastSeq();
  const fan = await open(`&since=${end - 5}&v=2`);
  assert.equal(fan.of('snapshot').length, 0);
  contiguous(seqs(fan), end - 4);
  await close(fan);
});

test('beyond the cap a socket is refused, and a freed place is taken again', async () => {
  const eight = await Promise.all(Array.from({ length: 8 }, () => open()));
  await assert.rejects(open(), { status: 503 });
  await close(eight.pop());
  eight.push(await open());
  await close(...eight);
});

test('a burst of chat is batched for new clients and unchanged for old ones', async () => {
  const [old, fan] = [await open(), await open('&v=2')];
  const post = async (text) => {
    const { body } = await server.call('/api/matches/demo/chat', { token: admin, body: { text } });
    return body.message.id;
  };
  await post('first');
  const removed = await post('second');
  await post('third');
  await post('fourth');
  // Removed while still waiting to be sent: it must never arrive.
  assert.equal((await server.call(`/api/matches/demo/chat/${removed}`, { token: admin, method: 'DELETE' })).status, 200);
  await waitFor(() => fan.of('chat_batch').length === 1, { timeout: 4000 });
  assert.deepEqual(old.of('chat').map((m) => m.text), ['first', 'second', 'third', 'fourth']);
  assert.equal(old.of('chat_batch').length, 0);
  assert.deepEqual(fan.of('chat').map((m) => m.text), ['first']);
  assert.deepEqual(fan.of('chat_batch')[0].messages.map((m) => m.text), ['third', 'fourth']);
  await close(old, fan);
});

test('shutting down closes sockets in slices and refuses new ones', async () => {
  await ensureMatch('demo');
  const own = http.createServer();
  const drain = attachHub(own);
  await new Promise((resolve) => own.listen(0, resolve));
  const base = `http://localhost:${own.address().port}`;
  const six = await Promise.all(Array.from({ length: 6 }, () => open('', base)));
  const drained = drain(400);
  await assert.rejects(open('', base), { status: 503 });
  const closes = await Promise.all(six.map((s) => s.closed));
  await drained;
  assert.ok(closes.every((c) => c.code === 1012), JSON.stringify(closes));
  const times = closes.map((c) => c.at);
  assert.ok(Math.max(...times) - Math.min(...times) >= 150, 'spread out, not all at once');
  own.close();
});
