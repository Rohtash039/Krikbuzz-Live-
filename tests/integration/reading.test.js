import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, dropDb, sql } from '../helpers/db.js';
import { startServer } from '../helpers/server.js';

const url = await freshDb('reading');
const server = await startServer(url, { SIM_ENABLED: 'false' });
after(async () => {
  await server.stop();
  await dropDb('reading');
});

const admin = await server.adminToken();
const get = async (path, token) => (await server.call(path, { token })).body;
const fan = (await server.call('/api/auth/signup', { body: { email: 'r@krik.dev', password: 'secret123', name: 'Rae' } })).body;
await server.call('/api/matches/demo/predictions', { token: fan.token, body: { innings: 1, over: 1, bucket: '6-10' } });
for (let i = 0; i < 40; i++) {
  const { match } = await get('/api/matches/demo');
  if ((await sql(url, `SELECT count(*)::int AS n FROM matches WHERE channel_id = 'demo'`))[0].n >= 2) break;
  await server.call('/api/matches/demo/simulate', { token: admin, body: { count: 36 } });
  assert.ok(match);
}
const [teamRows] = [await sql(url, 'SELECT id, name FROM teams ORDER BY id')];
const scheduled = (await server.call('/api/admin/matches', {
  token: admin, body: { teamAId: teamRows[0].id, teamBId: teamRows[2].id, venue: 'Harbour Oval', startsAt: '2027-01-02T14:00:00Z' },
})).body.id;

test('the list: demo first, then what is scheduled, then results, with the demo\'s next fixtures', async () => {
  const body = await get('/api/matches');
  assert.equal(body.matches[0].id, 'demo');
  assert.equal(body.matches[0].status, 'live');
  assert.deepEqual(body.matches.map((m) => m.status), ['live', 'scheduled', 'completed', 'completed']);
  const [, next, latest, earlier] = body.matches;
  assert.deepEqual([next.id, next.venue, next.startsAt], [scheduled, 'Harbour Oval', '2027-01-02T14:00:00.000Z']);
  assert.deepEqual([latest.id, earlier.id], ['demo-2', 'demo-1']);
  assert.ok(latest.result);
  assert.ok(latest.score.length >= 2); // more if it took a super over
  assert.equal(body.fixtures.length, 3);
  assert.equal(body.fixtures[0].run, (await get('/api/matches/demo/scorecard')).state.run + 1);
  assert.equal(body.fixtures[0].teams.length, 2);

  const older = await get(`/api/matches?before=${encodeURIComponent(latest.completedAt)}`);
  assert.deepEqual(older.matches.map((m) => m.id), ['demo-1']);
});

test('a finished match has its own scorecard and balls, and takes no more fans', async () => {
  const { match } = await get('/api/matches/demo-1');
  assert.equal(match.status, 'completed');
  const card = await get('/api/matches/demo-1/scorecard');
  assert.equal(card.state.result, match.result);
  assert.ok(card.recentBalls.length > 100);
  assert.ok(card.recentBalls.every((b) => b.run === 1));
  assert.equal((await get('/api/matches/demo-1/balls?since=0')).balls.length, card.recentBalls.length);
  assert.ok(Array.isArray((await get('/api/matches/demo-1/summaries')).summaries));
  for (const [path, body] of [['chat', { text: 'hi' }], ['predictions', { innings: 1, over: 1, bucket: '0-5' }]]) {
    assert.equal((await server.call(`/api/matches/demo-1/${path}`, { token: fan.token, body })).status, 409, path);
  }
  assert.equal((await server.call('/api/matches/demo-999')).status, 404);
});

test('teams, players and the points table', async () => {
  const { teams } = await get('/api/teams');
  assert.equal(teams.length, 6);
  const home = teams.find((t) => t.name === 'Mumbai Monsoon');
  const team = await get(`/api/teams/${home.id}`);
  assert.equal(team.players.length, 11);
  assert.equal(team.matches[0].id, scheduled === team.matches[0].id ? scheduled : 'demo-1');
  assert.equal(team.record.played, 1);

  const opener = await get(`/api/players/${team.players[0].id}`);
  assert.equal(opener.player.team.name, 'Mumbai Monsoon');
  assert.equal(opener.batting.matches, 1);
  const [sum] = await sql(url, 'SELECT sum(runs)::int AS runs FROM player_match_stats WHERE player_id = $1', [team.players[0].id]);
  assert.equal(opener.batting.runs, sum.runs);
  assert.equal(opener.recent[0].matchId, 'demo-1');

  const { tournaments } = await get('/api/tournaments');
  assert.deepEqual([tournaments[0].name, tournaments[0].season, tournaments[0].played], ['Krikbuzz Premier T20', 1, 2]);
  const season = await get(`/api/tournaments/${tournaments[0].id}`);
  assert.equal(season.table.length, 4);
  assert.equal(season.table.reduce((n, r) => n + r.points, 0), 4);
  assert.equal(season.matches.length, 2);

  for (const path of ['/api/teams/999', '/api/players/abc', '/api/tournaments/999']) {
    assert.equal((await server.call(path)).status, 404, path);
  }
});

test('a fan sees their own predictions, with the match named', async () => {
  assert.equal((await server.call('/api/me/predictions')).status, 401);
  const { predictions } = await get('/api/me/predictions', fan.token);
  assert.equal(predictions[0].matchName.includes(' vs ') || predictions[0].matchId === 'demo', true);
  assert.equal(predictions[0].status, 'scored');
});
