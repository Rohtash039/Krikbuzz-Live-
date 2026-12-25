import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, dropDb, sql } from '../helpers/db.js';
import { startServer, waitFor } from '../helpers/server.js';

const url = await freshDb('jobs');
const server = await startServer(url, { SIM_ENABLED: 'false' });
after(async () => {
  await server.stop();
  await dropDb('jobs');
});

const admin = await server.adminToken();
const boss = (method, path) => server.call(`/api/admin${path}`, { method, token: admin });
// A kind nothing works on, so it stays where the test puts it.
const park = async (kind, status, error = null) => (await sql(url,
  `INSERT INTO jobs (kind, payload, status, attempts, last_error) VALUES ($1, '{"secret":"x"}', $2, 5, $3) RETURNING id::int`,
  [kind, status, error]))[0].id;

test('an admin sees what is waiting and what was given up on, and can retry or discard it', async () => {
  await park('nothing', 'queued');
  const again = await park('nothing', 'failed', 'provider said no');
  const drop = await park('nothing', 'failed', 'bad address');

  const seen = (await boss('GET', '/jobs')).body;
  assert.deepEqual(seen.queue.map((q) => [q.status, q.count]), [['failed', 2], ['queued', 1]]);
  assert.deepEqual(seen.dead.map((d) => d.error).sort(), ['bad address', 'provider said no']);
  assert.doesNotMatch(JSON.stringify(seen), /secret/, 'payloads can name people');

  assert.equal((await boss('POST', `/jobs/${again}/retry`)).status, 200);
  assert.equal((await boss('DELETE', `/jobs/${drop}`)).status, 200);
  assert.equal((await boss('DELETE', `/jobs/${drop}`)).status, 404);
  assert.equal((await boss('POST', `/jobs/${again}/retry`)).status, 404, 'no longer dead');
  assert.deepEqual(await sql(url, 'SELECT status, attempts FROM jobs WHERE id = $1', [again]), [{ status: 'queued', attempts: 0 }]);

  const fan = (await server.call('/api/auth/signup', { body: { email: 'f@krik.dev', password: 'secret123', name: 'Fay' } })).body;
  assert.equal((await server.call('/api/admin/jobs', { token: fan.token })).status, 403);
  const actions = await sql(url, `SELECT action FROM audit_log WHERE action LIKE 'job%' ORDER BY id`);
  assert.deepEqual(actions.map((a) => a.action), ['jobs.list', 'job.retry', 'job.discard']);
});

test('the server works through queued jobs', async () => {
  await sql(url, `INSERT INTO jobs (kind, payload) VALUES ('notify', $1)`,
    [JSON.stringify({ matchId: 'demo', kind: 'wicket', facts: { teams: [] }, at: Date.now() })]);
  await waitFor(async () => !(await sql(url, `SELECT 1 FROM jobs WHERE kind = 'notify'`)).length);
});
