import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { freshDb, dropDb, sql } from '../helpers/db.js';
import { startServer, waitFor } from '../helpers/server.js';

const url = await freshDb('registry');
let server = await startServer(url, { TICK_MS: '300' });
const servers = [server];
after(async () => {
  for (const s of servers) await s.stop();
  await dropDb('registry');
});

const add = (id, { source = 'simulator', status = 'live', a = 'Delhi Falcons', b = 'Punjab Panthers' } = {}) => sql(url,
  `INSERT INTO matches (id, name, source, status, team_a_id, team_b_id)
   SELECT $1, $1, $2, $3, a.id, b.id FROM teams a, teams b WHERE a.name = $4 AND b.name = $5`,
  [id, source, status, a, b]);
const ballsOf = async (id, on = server) => (await on.call(`/api/matches/${id}/balls?since=0`)).body?.balls ?? [];
const info = async (id) => (await server.call(`/api/matches/${id}`)).body.match;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('a second match runs beside the demo, with its own teams and sequence', async () => {
  await add('friendly');
  const balls = await waitFor(async () => { const b = await ballsOf('friendly'); return b.length > 2 && b; });
  assert.deepEqual([balls[0].seq, balls[0].battingTeam, balls[0].bowlingTeam], [1, 'Delhi Falcons', 'Punjab Panthers']);
  assert.equal((await ballsOf('demo'))[0].battingTeam, 'Mumbai Monsoon');
  const { matches } = (await server.call('/api/matches')).body;
  assert.equal(matches[0].id, 'demo');
  assert.ok(matches.some((m) => m.id === 'friendly' && m.status === 'live'));
});

test('a match that is stuck does not delay the demo', async () => {
  const blocker = new pg.Client({ connectionString: url });
  await blocker.connect();
  await blocker.query('BEGIN');
  await blocker.query(`SELECT 1 FROM matches WHERE id = 'friendly' FOR UPDATE`);
  await sleep(500);
  const before = (await ballsOf('demo')).length;
  const stuck = (await ballsOf('friendly')).length;
  await sleep(2400);
  assert.ok((await ballsOf('demo')).length - before >= 6, 'demo kept its pace');
  assert.equal((await ballsOf('friendly')).length, stuck);
  await blocker.query('ROLLBACK');
  await blocker.end();
  await waitFor(async () => (await ballsOf('friendly')).length > stuck);
});

test('a one-off match ends for good and is recorded', async () => {
  const token = await server.adminToken();
  const bowl = () => server.call('/api/matches/friendly/simulate', { token, body: { count: 36 } });
  for (let i = 0; i < 12 && (await info('friendly')).status !== 'completed'; i++) await bowl();
  const done = await info('friendly');
  assert.equal(done.status, 'completed');
  assert.ok(done.result);
  assert.equal(done.openPrediction, null);
  const count = (await ballsOf('friendly')).length;
  await sleep(1000);
  assert.equal((await ballsOf('friendly')).length, count);
  assert.equal((await bowl()).status, 409);
  const [row] = await sql(url, `SELECT status, result, scorecard IS NOT NULL AS saved FROM matches WHERE id = 'friendly'`);
  assert.deepEqual(row, { status: 'completed', result: done.result, saved: true });
  assert.equal((await sql(url, `SELECT count(*)::int AS n FROM player_match_stats WHERE match_id = 'friendly'`))[0].n, 22);

  const fan = (await server.call('/api/auth/signup', { body: { email: 'r@krik.dev', password: 'secret123', name: 'Ria' } })).body;
  const late = await server.call('/api/matches/friendly/predictions', { token: fan.token, body: { innings: 2, over: 20, bucket: '0-5' } });
  assert.equal(late.status, 409);
  const next = await server.call('/api/matches/friendly/predictions', { token: fan.token, body: { innings: 1, over: 1, bucket: '0-5' } });
  assert.equal(next.status, 409, 'there is no next match to predict');
});

test('a manual match is never simulated', async () => {
  await add('by-hand', { source: 'manual' });
  await waitFor(async () => (await server.call('/api/matches/by-hand')).status === 200);
  await sleep(1200);
  assert.equal((await ballsOf('by-hand')).length, 0);
  const res = await server.call('/api/matches/by-hand/simulate', { token: await server.adminToken(), body: {} });
  assert.equal(res.status, 409);
});

test('without Redis, another instance finds new matches, and the leader sees its balls', async () => {
  const follower = await startServer(url, { SIM_ENABLED: 'false' });
  servers.push(follower);
  await add('later', { a: 'Kolkata Comets', b: 'Chennai Cyclones' });
  await waitFor(async () => (await ballsOf('later', follower)).length > 1);

  await add('quiet', { source: 'manual' }); // nobody ticks it, so only a poll can bring its balls
  await sql(url, `UPDATE matches SET source = 'simulator', status = 'scheduled' WHERE id = 'quiet'`);
  await waitFor(async () => (await follower.call('/api/matches/quiet')).status === 200);
  const token = await follower.adminToken();
  assert.equal((await follower.call('/api/matches/quiet/simulate', { token, body: { count: 3 } })).status, 200);
  await waitFor(async () => (await ballsOf('quiet')).length >= 3);
});
