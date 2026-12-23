// What has to follow a correction, rain or a new signing.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, dropDb, sql } from '../helpers/db.js';
import { startServer, waitFor } from '../helpers/server.js';

const url = await freshDb('aftermath');
// The simulator runs, so this instance leads and writes innings summaries.
const server = await startServer(url, { TICK_MS: '2900' });
after(async () => {
  await server.stop();
  await dropDb('aftermath');
});

const admin = await server.adminToken();
const boss = (method, path, body) => server.call(path, { method, token: admin, body });
const teams = await sql(url, 'SELECT t.id, array_agg(p.id ORDER BY p.position) AS ids, array_agg(p.name ORDER BY p.position) AS names FROM teams t JOIN players p ON p.team_id = t.id GROUP BY t.id ORDER BY t.id LIMIT 2');
const [home, away] = teams;
const opening = { striker: home.names[0], nonStriker: home.names[1], bowler: away.names[10] };

async function newMatch(maxOvers) {
  const { body } = await boss('POST', '/api/admin/matches', { teamAId: home.id, teamBId: away.id, maxOvers });
  await boss('PATCH', `/api/admin/matches/${body.id}`, { action: 'start', xiA: home.ids, xiB: away.ids });
  return body.id;
}
const lastSeq = async (id) => (await sql(url, 'SELECT last_seq FROM matches WHERE id = $1', [id]))[0].last_seq;
async function send(id, path, body) {
  const res = await boss('POST', `/api/matches/${id}/${path}`, { expectedSeq: await lastSeq(id), ...body });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.event;
}
const summaries = async (id) => (await server.call(`/api/matches/${id}/summaries`)).body.summaries;

test('a corrected innings gets a new summary, and a reopened one loses it', async () => {
  const id = await newMatch(1);
  const first = await send(id, 'events', { type: 'ball', ...opening, runs: 4 });
  for (let i = 0; i < 4; i++) await send(id, 'events', { type: 'ball', runs: 0 });
  const last = await send(id, 'events', { type: 'ball', runs: 0 });
  const headline = () => summaries(id).then((s) => s.find((x) => x.innings === 1)?.headline);
  assert.match(await waitFor(headline), /4\/0/);

  await send(id, 'corrections', { target: first.seq, replacement: { type: 'ball', ...opening, runs: 6 } });
  await waitFor(async () => /6\/0/.test(await headline()));
  await send(id, 'corrections', { target: last.seq, replacement: null });
  await waitFor(async () => (await summaries(id)).length === 0);
});

test('rain before the first ball shortens both innings', async () => {
  const id = await newMatch(2);
  await send(id, 'events', { type: 'revise', maxOvers: 1 });
  assert.equal((await server.call(`/api/matches/${id}/scorecard`)).body.state.maxOvers, 1);
  await send(id, 'events', { type: 'ball', ...opening, runs: 1 });
  for (let i = 0; i < 5; i++) await send(id, 'events', { type: 'ball', runs: 0 });
  await send(id, 'events', { type: 'ball', striker: away.names[0], nonStriker: away.names[1], bowler: home.names[10], runs: 0 });
  const { state } = (await server.call(`/api/matches/${id}/scorecard`)).body;
  assert.deepEqual(state.innings.map((i) => [i.maxOvers, i.complete]), [[1, true], [1, false]]);
});

test('fewer overs during the first innings carry to the second', async () => {
  const id = await newMatch(2);
  await send(id, 'events', { type: 'ball', ...opening, runs: 1 });
  await send(id, 'events', { type: 'revise', maxOvers: 1 });
  for (let i = 0; i < 5; i++) await send(id, 'events', { type: 'ball', runs: 0 });
  await send(id, 'events', { type: 'ball', striker: away.names[0], nonStriker: away.names[1], bowler: home.names[10], runs: 0 });
  const { state } = (await server.call(`/api/matches/${id}/scorecard`)).body;
  assert.deepEqual([state.innings[1].maxOvers, state.innings[1].ballsRemaining], [1, 5]);
});

test('a player signed to a demo team gets no figures for matches they are not in', async () => {
  const [team] = await sql(url, `SELECT id FROM teams WHERE name = 'Mumbai Monsoon'`);
  const signed = (await boss('POST', '/api/admin/players', { teamId: team.id, name: 'New Signing' })).body.id;
  for (let i = 0; i < 20; i++) {
    if ((await sql(url, `SELECT 1 FROM matches WHERE id = 'demo-1'`)).length) break;
    await boss('POST', '/api/matches/demo/simulate', { count: 36 });
  }
  assert.equal((await sql(url, `SELECT count(*)::int AS n FROM player_match_stats WHERE match_id = 'demo-1'`))[0].n, 22);
  assert.equal((await server.call(`/api/players/${signed}`)).body.batting.matches, 0);
});

test('alerts can still be turned off on a finished demo match', async () => {
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'k', auth: 'secret' } };
  assert.equal((await server.call('/api/matches/demo/push', { body: sub })).status, 201);
  assert.equal((await server.call('/api/matches/demo-1/push', { method: 'DELETE', body: sub })).status, 200);
  assert.equal((await sql(url, 'SELECT count(*)::int AS n FROM push_subscriptions'))[0].n, 0);
});
