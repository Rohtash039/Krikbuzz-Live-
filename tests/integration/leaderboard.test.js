import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, dropDb, sql } from '../helpers/db.js';
import { startServer } from '../helpers/server.js';

const url = await freshDb('leaderboard');
process.env.DATABASE_URL = url;
const { refresh, rebuild, verify, fillIfStale, PICKED } = await import('../../server/src/core/totals.js');
const { transaction, closePools } = await import('../../server/src/db/pool.js');
// The tests read right after changing the database themselves, so nothing is kept between reads.
const server = await startServer(url, { SIM_ENABLED: 'false', READ_CACHE_MS: '0' });
after(async () => {
  await server.stop();
  await closePools();
  await dropDb('leaderboard');
});

const admin = await server.adminToken();
const boss = (method, path, body) => server.call(path, { method, token: admin, body });
const simulate = (body) => boss('POST', '/api/matches/demo/simulate', body);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0;
async function fan(name) {
  const { body } = await server.call('/api/auth/signup', { body: { email: `l${n++}-${Date.now()}@krik.dev`, password: 'secret123', name } });
  return { id: body.user.id, token: body.token };
}
const predict = (who, match, body) => server.call(`/api/matches/${match}/predictions`, { token: who.token, body });
const openOver = async (match = 'demo') => (await server.call(`/api/matches/${match}`)).body.match.openPrediction;
const board = async (query = '', match = 'demo') => (await server.call(`/api/matches/${match}/leaderboard${query}`)).body.leaderboard;
const pointsOf = async (who, query, match) => (await board(query, match)).find((r) => r.userId === who.id)?.points;
const total = async (who, scope, period = 'all') => (await sql(url,
  'SELECT points, picks FROM board_totals WHERE scope = $1 AND period = $2 AND user_id = $3', [scope, period, who.id]))[0];

/** Bowls dot balls until this fan's pick on the open over has been scored. */
async function scoreOver(who) {
  const { run, innings, over } = await openOver();
  assert.equal((await predict(who, 'demo', { run, innings, over, bucket: '0-5' })).status, 201);
  for (let i = 0; i < 30; i++) {
    await simulate({ runs: 0 });
    const [row] = await sql(url, 'SELECT status FROM predictions WHERE user_id = $1 AND run = $2 AND innings = $3 AND over = $4',
      [who.id, run, innings, over]);
    if (row.status === 'scored') return;
  }
  assert.fail('the over was never scored');
}

test('a scored over is on every board at once, and the totals match a fresh count', async () => {
  const who = await fan('Scorer');
  await scoreOver(who);
  for (const query of ['', '?period=week', '?period=match']) assert.equal(await pointsOf(who, query), 10, query);
  assert.equal((await total(who, '*')).points, 10, 'leagues count it too');
  assert.deepEqual(await verify(), []);
});

test('after a correction the totals follow', async () => {
  const teams = await sql(url, 'SELECT t.id, array_agg(p.id ORDER BY p.position) AS ids, array_agg(p.name ORDER BY p.position) AS names FROM teams t JOIN players p ON p.team_id = t.id GROUP BY t.id ORDER BY t.id LIMIT 2');
  const [home, away] = teams;
  const made = await boss('POST', '/api/admin/matches', { teamAId: home.id, teamBId: away.id, venue: 'Ground', source: 'manual' });
  const id = made.body.id;
  await boss('PATCH', `/api/admin/matches/${id}`, { action: 'start', xiA: home.ids, xiB: away.ids, battingFirst: home.id });
  const lastSeq = async () => (await sql(url, 'SELECT last_seq FROM matches WHERE id = $1', [id]))[0].last_seq;
  const enter = async (entry) => {
    const res = await boss('POST', `/api/matches/${id}/events`, { expectedSeq: await lastSeq(), ...entry });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body.event;
  };
  const who = await fan('Corrected');
  assert.equal((await predict(who, id, { innings: 1, over: 1, bucket: '0-5' })).status, 201);
  const first = await enter({ type: 'ball', striker: home.names[0], nonStriker: home.names[1], bowler: away.names[10], runs: 0 });
  for (let i = 0; i < 5; i++) await enter({ type: 'ball', runs: 0 });
  assert.equal(await pointsOf(who, '?period=match', id), 10);

  const fixed = await boss('POST', `/api/matches/${id}/corrections`,
    { expectedSeq: await lastSeq(), target: first.seq, replacement: { type: 'ball', striker: home.names[0], nonStriker: home.names[1], bowler: away.names[10], runs: 6 } });
  assert.equal(fixed.status, 200, JSON.stringify(fixed.body));
  assert.equal(await pointsOf(who, '?period=match', id), 3, 'six runs: the neighbouring range');
  assert.equal((await total(who, '*')).points, 3);
  assert.deepEqual(await verify(), []);

  // Undo: the over is no longer complete, so the pick is pending and counts nowhere.
  const last = (await server.call(`/api/matches/${id}/scorecard`)).body.lastSeq;
  const [{ seq: target }] = await sql(url, `SELECT seq FROM balls WHERE match_id = $1 AND data->>'type' = 'ball' ORDER BY seq DESC LIMIT 1`, [id]);
  assert.equal((await boss('POST', `/api/matches/${id}/corrections`, { expectedSeq: last, target, replacement: null })).status, 200);
  assert.equal(await total(who, '*'), undefined);
  assert.equal(await total(who, id, 'r:1'), undefined);
  assert.deepEqual(await verify(), []);
});

test('one fan scored in two matches at the same moment loses neither', async () => {
  const who = await fan('Both');
  await sql(url, `INSERT INTO matches (id, name, status) VALUES ('other', 'Other', 'completed')`);
  const score = (match, hold) => transaction(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO predictions (user_id, match_id, run, innings, over, bucket, status, points, actual, scored_at)
       VALUES ($1, $2, 9, 1, 1, '0-5', 'scored', 10, 0, now()) RETURNING ${PICKED}`, [who.id, match]);
    await refresh(client, rows.map((row) => ({ ...row, matchId: match, run: 9 })));
    await sleep(hold); // keeps the first transaction open while the second works
  });
  await Promise.all([score('demo', 400), sleep(100).then(() => score('other', 0))]);
  assert.deepEqual([(await total(who, '*')).points, (await total(who, '*')).picks], [20, 2]);
});

test('verify finds a wrong total, and rebuild puts it right', async () => {
  const who = await fan('Drift');
  await scoreOver(who);
  await sql(url, 'UPDATE board_totals SET points = 999 WHERE user_id = $1', [who.id]);
  assert.ok((await verify()).some((row) => row.userId === who.id && row.stored[0] === 999));
  await rebuild({ batch: 1 });
  assert.deepEqual(await verify(), []);
});

test('picks scored before totals were kept are added up at the next start', async () => {
  const who = await fan('Early');
  await sql(url, `INSERT INTO predictions (user_id, match_id, run, innings, over, bucket, status, points, actual, scored_at)
                  VALUES ($1, 'demo', 1, 1, 9, '0-5', 'scored', 10, 0, now())`, [who.id]);
  await sql(url, `INSERT INTO settings (key, value) VALUES ('boards_stale', 'true') ON CONFLICT DO NOTHING`);
  await fillIfStale();
  assert.equal((await total(who, 'demo')).points, 10);
  assert.equal((await sql(url, `SELECT 1 FROM settings WHERE key = 'boards_stale'`)).length, 0);
});

test('a deleted account leaves every board', async () => {
  const who = await fan('Leaver');
  await scoreOver(who);
  assert.equal((await server.call('/api/me', { method: 'DELETE', token: who.token, body: { password: 'secret123' } })).status, 200);
  assert.equal((await sql(url, 'SELECT 1 FROM board_totals WHERE user_id = $1', [who.id])).length, 0);
  assert.deepEqual(await verify(), []);
});

test('an over with 5,000 picks is scored without holding up the match', async () => {
  const { run, innings, over } = await openOver();
  await sql(url, `INSERT INTO users (email, name, password_hash)
                  SELECT 'many' || i || '@krik.dev', 'fan ' || i, 'x' FROM generate_series(1, 5000) i`);
  await sql(url, `INSERT INTO predictions (user_id, match_id, run, innings, over, bucket)
                  SELECT id, 'demo', $1, $2, $3, '0-5' FROM users WHERE email LIKE 'many%'`, [run, innings, over]);
  let slowest = 0;
  for (let i = 0; i < 30; i++) {
    const began = Date.now();
    assert.equal((await simulate({ runs: 0 })).status, 200);
    slowest = Math.max(slowest, Date.now() - began);
    const [{ pending }] = await sql(url, `SELECT count(*)::int AS pending FROM predictions WHERE status = 'pending' AND run = $1 AND innings = $2 AND over = $3`, [run, innings, over]);
    if (!pending) break;
  }
  console.log(`slowest ball, the one that scored 5,000 picks: ${slowest} ms`);
  assert.equal((await board()).length, 50);
  assert.ok(slowest < 2000, `${slowest} ms`);
});
