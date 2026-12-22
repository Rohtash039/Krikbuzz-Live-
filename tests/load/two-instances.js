// G1: a fan on each instance sees the same balls and chat. Start them with
//   docker compose --profile scale up --build -d
import assert from 'node:assert/strict';
import WebSocket from 'ws';

const [A, B] = [process.env.A_URL || 'http://localhost:3001', process.env.B_URL || 'http://localhost:3002'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function open(base) {
  const messages = [];
  const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/ws?matchId=demo`);
  ws.on('message', (raw) => messages.push(JSON.parse(raw)));
  await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });
  return { ws, messages };
}

const a = await open(A);
const b = await open(B);
const { token } = await (await fetch(`${A}/api/auth/signup`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: `scale-${Date.now()}@test.local`, password: 'secret123', name: 'scale' }),
})).json();
const sent = await fetch(`${B}/api/matches/demo/chat`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
  body: JSON.stringify({ text: 'hello across instances' }),
});
assert.equal(sent.status, 201, 'a token from one instance works on the other');

await sleep(8000);
const seqs = (c) => c.messages.filter((m) => m.type === 'ball').map((m) => m.seq);
const [first, second] = [seqs(a), seqs(b)];
const common = first.filter((s) => second.includes(s));
assert.ok(common.length >= 3, 'both instances stream balls');
assert.ok(first.length - common.length <= 1 && second.length - common.length <= 1, 'no instance misses balls');
for (const list of [first, second]) list.forEach((s, i) => assert.equal(s, list[0] + i, 'contiguous, one simulator'));
assert.ok([a, b].every((c) => c.messages.some((m) => m.type === 'chat')), 'chat crosses instances');
a.ws.close();
b.ws.close();
console.log(`PASS: ${common.length} balls delivered by both instances`);
