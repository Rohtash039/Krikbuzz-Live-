import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { freshDb, dropDb } from '../helpers/db.js';
import { startServer, waitFor } from '../helpers/server.js';

const url = await freshDb('processes');
const redis = { REDIS_URL: process.env.TEST_REDIS_URL || 'redis://localhost:6380' };
const started = [];
const start = async (env) => {
  const server = await startServer(url, env);
  started.push(server);
  return server;
};
after(async () => {
  for (const server of started) await server.stop();
  await dropDb('processes');
});

test('web and worker refuse to start without Redis', async () => {
  for (const ROLE of ['web', 'worker']) {
    await assert.rejects(startServer(url, { ROLE }), /needs REDIS_URL/);
  }
});

test('a worker plays the match, and the web process serves it within a second', async () => {
  const web = await start({ ...redis, ROLE: 'web' });
  const worker = await start({ ...redis, ROLE: 'worker', TICK_MS: '500' });
  const delays = [];
  const ws = new WebSocket(`${web.base.replace('http', 'ws')}/ws?matchId=demo`);
  ws.on('message', (raw) => {
    const message = JSON.parse(raw);
    if (message.type === 'ball') delays.push(Date.now() - message.ts);
  });
  await waitFor(() => delays.length >= 6, { timeout: 20_000 });
  ws.close();
  assert.ok(Math.max(...delays) < 1000, `delays ${delays}`);
  assert.match(worker.logs(), /this instance is the leader/);
  assert.doesNotMatch(web.logs(), /this instance is the leader/);
  assert.equal((await web.call('/api/matches')).status, 200);
  assert.equal((await worker.call('/api/matches')).status, 404, 'the worker serves no API');
  assert.equal((await worker.call('/api/health')).status, 200);
});
