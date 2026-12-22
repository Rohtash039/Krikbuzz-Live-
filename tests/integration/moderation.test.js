import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { freshDb, dropDb, sql } from '../helpers/db.js';
import { startServer, waitFor } from '../helpers/server.js';
import { mockLlm } from '../helpers/mock-llm.js';

// Too slow to answer for a single message; the batched recheck answers and flags "sneaky".
const llm = await mockLlm(({ system, user }) => {
  if (!system.includes('batch')) return 'hang';
  return JSON.stringify({ abusive: JSON.parse(user).filter((m) => m.message.includes('sneaky')).map((m) => m.id) });
});
const url = await freshDb('moderation');
let server = await startServer(url, llm.env());

after(async () => {
  await server.stop();
  llm.close();
  await dropDb('moderation');
});

const fan = async (name) => (await server.call('/api/auth/signup', {
  body: { email: `${name}-${Date.now()}@test.local`, password: 'secret123', name },
})).body.token;
const post = (token, text) => server.call('/api/matches/demo/chat', { token, body: { text } });
const history = async () => (await server.call('/api/matches/demo/chat')).body.messages.map((m) => m.text);
const jobs = async () => (await sql(url, `SELECT count(*)::int AS n FROM jobs WHERE kind = 'moderate'`))[0].n;

test('a message the model could not check in time is posted, then retracted for everyone', async () => {
  const token = await fan('late');
  const events = [];
  const ws = new WebSocket(`${server.base.replace('http', 'ws')}/ws?matchId=demo`);
  ws.on('message', (raw) => events.push(JSON.parse(raw)));
  await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });

  const bad = await post(token, 'a sneaky insult the local rules miss');
  const fine = await post(token, 'what a lovely cover drive');
  assert.equal(bad.status, 201);
  assert.equal(fine.status, 201);

  const removed = await waitFor(() => events.find((e) => e.type === 'chat_removed'));
  assert.equal(removed.id, bad.body.message.id);
  assert.deepEqual(await history(), ['what a lovely cover drive']);
  await waitFor(async () => (await jobs()) === 0);
  ws.close();
});

test('the local rules still answer 422 straight away', async () => {
  const token = await fan('rude');
  assert.equal((await post(token, 'तू चूतिया है')).status, 422);
  assert.equal((await post(token, 'I will find you and beat you')).status, 422);
});

test('without an LLM key nothing is queued', async () => {
  await server.stop();
  server = await startServer(url);
  assert.equal((await post(await fan('quiet'), 'good running there')).status, 201);
  assert.equal(await jobs(), 0);
});
