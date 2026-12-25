import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, dropDb, sql } from '../helpers/db.js';
import { startServer, waitFor } from '../helpers/server.js';
import { mockLlm } from '../helpers/mock-llm.js';

let answer = 500;
const llm = await mockLlm(() => answer);
const url = await freshDb('aicontrol');
const server = await startServer(url, { ...llm.env(), SIM_ENABLED: 'false', LLM_MODERATION_DAILY_CAP: '3' });
after(async () => {
  await server.stop();
  llm.close();
  await dropDb('aicontrol');
});

const admin = await server.adminToken();
let n = 0;
const say = async () => {
  const { body } = await server.call('/api/auth/signup', { body: { email: `a${n}@krik.dev`, password: 'secret123', name: 'fan' } });
  return (await server.call('/api/matches/demo/chat', { token: body.token, body: { text: `good over number ${n++}` } })).status;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('past the daily cap chat still posts, and queued checks wait without using up attempts', async () => {
  answer = '{"abusive": false}';
  for (let i = 0; i < 5; i++) assert.equal(await say(), 201);
  const { today, caps } = (await server.call('/api/admin/ai', { token: admin })).body;
  assert.equal(caps.moderation, 3);
  assert.equal(today.moderation.calls, 3);
  assert.equal(llm.requests.length, 3);
  await waitFor(async () => (await sql(url, `SELECT 1 FROM jobs WHERE kind = 'moderate' AND run_at > now() + interval '30 seconds'`)).length === 2);
  await sleep(200);
  assert.deepEqual(await sql(url, `SELECT DISTINCT status, attempts FROM jobs WHERE kind = 'moderate'`), [{ status: 'queued', attempts: 0 }]);
});

test('a provider that keeps timing out is left alone, and the admin can see that', async () => {
  await sql(url, 'DELETE FROM llm_usage; DELETE FROM jobs; DELETE FROM chat');
  answer = 'hang';
  const patient = await startServer(url, { ...llm.env(), SIM_ENABLED: 'false' });
  try {
    const { body } = await patient.call('/api/auth/signup', { body: { email: 'p@krik.dev', password: 'secret123', name: 'fan' } });
    const post = async (text) => {
      const began = Date.now();
      assert.equal((await patient.call('/api/matches/demo/chat', { token: body.token, body: { text } })).status, 201);
      return Date.now() - began;
    };
    // The queued messages are rechecked in batches meanwhile; only the instant checks are counted.
    const instant = () => llm.requests.filter((r) => !r.system.includes('batch')).length;
    const before = instant();
    for (let i = 0; i < 5; i++) assert.ok(await post(`what a catch ${i}`) >= 700, 'waited for the model');
    // The chat limit is 5 in 10 seconds, so the sixth comes from someone else.
    const other = (await patient.call('/api/auth/signup', { body: { email: 'q@krik.dev', password: 'secret123', name: 'fan' } })).body;
    const began = Date.now();
    assert.equal((await patient.call('/api/matches/demo/chat', { token: other.token, body: { text: 'and another' } })).status, 201);
    assert.ok(Date.now() - began < 400, 'no waiting once the breaker is open');
    assert.equal(instant() - before, 5);
    const boss = await patient.adminToken();
    const { breakers } = (await patient.call('/api/admin/ai', { token: boss })).body;
    assert.deepEqual(breakers.filter((b) => b.key.endsWith(':quick')).map((b) => b.state), ['open']);
  } finally {
    await patient.stop();
  }
});
