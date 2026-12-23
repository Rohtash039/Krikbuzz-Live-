import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, dropDb, sql } from '../helpers/db.js';
import { startServer } from '../helpers/server.js';
import { buildState } from '../../shared/scorecard.js';

const url = await freshDb('archive');
const env = { SIM_ENABLED: 'false' };
let server = await startServer(url, env);

after(async () => {
  await server.stop();
  await dropDb('archive');
});

const restart = async (extra = {}) => {
  await server.stop();
  server = await startServer(url, { ...env, ...extra });
};
const demoRun = async () => (await sql(url, `SELECT run, complete FROM matches WHERE id = 'demo'`))[0];
/** Bowls until the demo has finished `run`. */
async function finish(run) {
  const token = await server.adminToken();
  for (;;) {
    const at = await demoRun();
    if (at.run > run || (at.run === run && at.complete)) return;
    await server.call('/api/matches/demo/simulate', { token, body: { count: 36 } });
  }
}
const record = async (id) => (await sql(url, `SELECT * FROM matches WHERE id = $1`, [id]))[0];
const count = async (table, where = 'true') => (await sql(url, `SELECT count(*)::int AS n FROM ${table} WHERE ${where}`))[0].n;

test('teams and squads are stored once', async () => {
  assert.equal(await count('teams'), 6);
  assert.equal(await count('players'), 66);
  await restart();
  assert.equal(await count('teams'), 6);
  assert.equal(await count('players'), 66);
});

test('a finished run is recorded with its result, scorecard and player figures', async () => {
  await finish(1);
  const { body } = await server.call('/api/matches/demo/balls?since=0');
  const state = buildState(body.balls.filter((b) => b.run === 1));
  assert.ok(state.complete);

  const match = await record('demo-1');
  assert.equal(match.status, 'completed');
  assert.equal(match.channel_id, 'demo');
  assert.equal(match.run, 1);
  assert.equal(match.result, state.result);
  assert.deepEqual(match.scorecard, JSON.parse(JSON.stringify(state)));
  assert.ok(match.completed_at);
  const teams = await sql(url, 'SELECT id, name FROM teams WHERE id IN ($1, $2)', [match.team_a_id, match.team_b_id]);
  assert.equal(teams.find((t) => t.id === match.team_a_id).name, state.innings[0].battingTeam);
  if (match.winner_team_id) assert.ok(state.result.includes(`${teams.find((t) => t.id === match.winner_team_id).name} won`));
  const [season] = await sql(url, 'SELECT season FROM tournaments WHERE id = $1', [match.tournament_id]);
  assert.equal(season.season, 1);

  assert.equal(await count('player_match_stats', `match_id = 'demo-1'`), 22);
  const [totals] = await sql(url, `SELECT sum(runs)::int AS runs, sum(wickets)::int AS wickets FROM player_match_stats WHERE match_id = 'demo-1'`);
  const [first, second] = state.innings;
  assert.equal(totals.runs, first.runs + second.runs - first.extras.total - second.extras.total);
  const runOuts = body.balls.filter((b) => b.run === 1 && b.innings <= 2 && b.wicket?.kind === 'runout').length;
  assert.equal(totals.wickets, first.wickets + second.wickets - runOuts);
});

test('the demo itself stays one live match, and records are not listed as live', async () => {
  const { body } = await server.call('/api/matches');
  assert.equal(body.matches[0].id, 'demo');
  assert.equal(body.matches[0].status, 'live');
  assert.equal((await server.call('/api/matches/demo/balls?since=0')).status, 200);
});

test('runs finished before the upgrade are filled in once, identically', async () => {
  const before = await record('demo-1');
  await sql(url, `DELETE FROM matches WHERE id = 'demo-1'`);
  await restart();
  const again = await record('demo-1');
  assert.deepEqual(again.scorecard, before.scorecard);
  assert.equal(again.result, before.result);
  assert.equal(again.completed_at.getTime(), before.completed_at.getTime());
  await restart();
  assert.equal(await count('matches', `channel_id = 'demo'`), 1);
  assert.equal(await count('player_match_stats', `match_id = 'demo-1'`), 22);
});

test('old raw balls go in whole matches, never the last five, and the records stay', async () => {
  await finish(6);
  await server.call('/api/matches/demo/simulate', { token: await server.adminToken(), body: {} });
  assert.equal(await count('balls', 'run = 1') > 0, true, 'kept for a day by default');

  await restart({ DEMO_BALL_RETENTION_HOURS: '0' });
  await finish(7);
  await server.call('/api/matches/demo/simulate', { token: await server.adminToken(), body: {} });
  const runs = (await sql(url, 'SELECT DISTINCT run FROM balls ORDER BY run')).map((r) => r.run);
  assert.deepEqual(runs, [4, 5, 6, 7, 8]);
  assert.equal(await count('matches', `channel_id = 'demo'`), 7);
});
