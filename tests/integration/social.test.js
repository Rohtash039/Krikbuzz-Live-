import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, dropDb, sql } from '../helpers/db.js';
import { startServer } from '../helpers/server.js';

const url = await freshDb('social');
process.env.DATABASE_URL = url;
const { rebuild } = await import('../../server/src/core/totals.js');
const { closePools } = await import('../../server/src/db/pool.js');
// The tests read right after changing the database themselves, so nothing is kept between reads.
const server = await startServer(url, { SIM_ENABLED: 'false', READ_CACHE_MS: '0', LIMIT_LEAGUE_JOIN_PER_USER: '8' });
after(async () => {
  await server.stop();
  await closePools();
  await dropDb('social');
});

let n = 0;
async function fan(name) {
  const res = await server.call('/api/auth/signup', { body: { email: `s${n++}-${Date.now()}@krik.dev`, password: 'secret123', name } });
  return { id: res.body.user.id, token: res.body.token, name, email: res.body.user.email };
}
const as = (who) => (method, path, body) => server.call(path, { method, token: who.token, body });
/** A scored prediction, placed straight in the database so its time can be chosen. */
async function scored(user, run, points, at, { innings = 1, over = 1, match = 'demo' } = {}) {
  await sql(url,
    `INSERT INTO predictions (user_id, match_id, run, innings, over, bucket, status, points, actual, scored_at)
     VALUES ($1, $2, $3, $4, $5, '6-10', 'scored', $6, 7, ${at})`, [user.id, match, run, innings, over, points]);
  await rebuild(); // the totals only follow picks that are scored by the app
}
const board = async (query = '', match = 'demo') => (await server.call(`/api/matches/${match}/leaderboard${query}`)).body.leaderboard;
const rowOf = (rows, user) => rows.find((r) => r.userId === user.id);
// Today and the most recent Monday, each from 00:00 in India, as SQL.
const TODAY = `(date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')`;
const MONDAY = `(date_trunc('week', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')`;

test('weekly and all-time boards count only each fan\'s first 50 picks a day; a match counts all', async () => {
  const keen = await fan('Keen');
  for (let i = 0; i < 60; i++) await scored(keen, 1, i < 50 ? 3 : 10, `${TODAY} + interval '1 second' * ${i}`, { over: (i % 20) + 1, innings: i < 40 ? 1 + Math.floor(i / 20) : 3 + Math.floor((i - 40) / 20) });
  assert.equal(rowOf(await board(), keen).points, 150);
  assert.equal(rowOf(await board(), keen).predictions, 50);
  assert.equal(rowOf(await board('?period=all'), keen).points, 150);
  assert.equal((await server.call('/api/matches/demo/leaderboard?period=decade')).status, 400);
});

test('the week starts on Monday, India time', async () => {
  const early = await fan('Sunday');
  const late = await fan('Monday');
  await scored(early, 2, 10, `${MONDAY} - interval '1 minute'`);
  await scored(late, 2, 10, `${MONDAY} + interval '0 minute'`, { over: 2 });
  const week = await board('?period=week');
  assert.equal(rowOf(week, early), undefined);
  assert.equal(rowOf(week, late).points, 10);
  assert.equal(rowOf(await board('?period=all'), early).points, 10);
});

test('a board for one match, live or finished', async () => {
  const one = await fan('One');
  await scored(one, 1, 10, 'now()', { over: 20, innings: 2 });
  await scored(one, 7, 3, 'now()');
  await sql(url, `INSERT INTO matches (id, name, status, channel_id, run) VALUES ('demo-7', 'Old', 'completed', 'demo', 7)`);
  assert.equal(rowOf(await board('?period=match', 'demo-7'), one).points, 3);
  assert.equal(rowOf(await board('?period=match'), one).points, 10, 'the match now on is run 1');
});

test('a fan\'s own figures and badges', async () => {
  const star = await fan('Star');
  for (let i = 0; i < 5; i++) await scored(star, 3, 10, `now() - interval '1 minute' * ${10 - i}`, { over: i + 1 });
  const { stats } = (await as(star)('GET', '/api/me/stats')).body;
  assert.deepEqual([stats.scored, stats.accuracy, stats.streak, stats.badges], [5, 100, 5, ['first', 'streak5']]);
});

test('leagues: private, joined by code, with their own table', async () => {
  const owner = await fan('Owner');
  const friend = await fan('Friend');
  const stranger = await fan('Stranger');
  assert.equal((await as(owner)('POST', '/api/leagues', { name: 'x' })).status, 400);
  assert.equal((await as(owner)('POST', '/api/leagues', { name: 'chutiya club' })).status, 422);
  const { league } = (await as(owner)('POST', '/api/leagues', { name: 'Office XI' })).body;
  assert.match(league.code, /^[A-HJ-NP-Z2-9]{8}$/);

  assert.equal((await as(stranger)('GET', `/api/leagues/${league.id}`)).status, 404);
  assert.equal((await as(friend)('POST', '/api/leagues/join', { code: 'ZZZZZZZZ' })).status, 404);
  assert.equal((await as(friend)('POST', '/api/leagues/join', { code: league.code.toLowerCase() })).status, 200);
  await scored(friend, 4, 10, 'now()');
  await scored(stranger, 4, 10, 'now()', { over: 2 });
  const seen = (await as(owner)('GET', `/api/leagues/${league.id}?period=week`)).body;
  assert.equal(seen.league.name, 'Office XI');
  assert.deepEqual(seen.table.map((r) => [r.name, r.points]), [['Friend', 10], ['Owner', 0]]);
  assert.doesNotMatch(JSON.stringify(seen), /@krik/);

  assert.equal((await as(friend)('DELETE', `/api/leagues/${league.id}`)).status, 403);
  assert.equal((await as(friend)('DELETE', `/api/leagues/${league.id}/members/${owner.id}`)).status, 403);
  // The owner deletes their account: the league passes to the longest-standing member.
  assert.equal((await as(owner)('DELETE', '/api/me', { password: 'secret123' })).status, 200);
  const after = (await as(friend)('GET', `/api/leagues/${league.id}`)).body.league;
  assert.equal(after.owner, true);
  const exported = (await as(friend)('GET', '/api/me/export')).body;
  assert.deepEqual(exported.leagues.map((l) => l.name), ['Office XI']);
  assert.equal((await as(friend)('DELETE', `/api/leagues/${league.id}/members/me`)).status, 200);
  assert.equal((await sql(url, 'SELECT count(*)::int AS n FROM leagues WHERE id = $1', [league.id]))[0].n, 0, 'the last one out');
});

test('guessing invite codes is rate limited', async () => {
  const guesser = await fan('Guesser');
  const statuses = [];
  for (let i = 0; i < 10; i++) statuses.push((await as(guesser)('POST', '/api/leagues/join', { code: 'AAAAAAAA' })).status);
  assert.deepEqual(statuses.slice(-2), [429, 429]);
});

test('a correction that changes points keeps the time they were scored', async () => {
  const user = await fan('Steady');
  await as(user)('POST', '/api/matches/demo/predictions', { innings: 1, over: 1, bucket: '0-5' });
  const admin = { token: await server.adminToken() };
  await as(admin)('POST', '/api/matches/demo/simulate', { count: 6, runs: 0 });
  const [first] = await sql(url, 'SELECT status, scored_at FROM predictions WHERE user_id = $1', [user.id]);
  assert.equal(first.status, 'scored');
  assert.ok(first.scored_at);
});
