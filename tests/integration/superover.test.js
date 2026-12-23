import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, dropDb, sql } from '../helpers/db.js';
import { startServer } from '../helpers/server.js';
import { buildState } from '../../shared/scorecard.js';

const url = await freshDb('superover');
const server = await startServer(url, { SIM_ENABLED: 'false' });
after(async () => {
  await server.stop();
  await dropDb('superover');
});

const token = await server.adminToken();
const fan = (await server.call('/api/auth/signup', { body: { email: 's@krik.dev', password: 'secret123', name: 'Sia' } })).body;
const simulate = (body) => server.call('/api/matches/demo/simulate', { token, body });
const balls = async () => (await server.call('/api/matches/demo/balls?since=0')).body.balls;
const state = async () => buildState((await balls()).filter((b) => b.run === 1));
const predict = (body) => server.call('/api/matches/demo/predictions', { token: fan.token, body });

test('a tied demo match goes to a super over, can be predicted, and is recorded with its winner', async () => {
  // Force a tie: the first innings scores only fours in its first over, then nothing.
  const bowl = async (outcome, n) => { for (let i = 0; i < n; i++) await simulate(outcome); };
  await bowl({ runs: 4 }, 6);
  for (let i = 0; i < 19; i++) await bowl({ runs: 0 }, 6);
  await bowl({ runs: 4 }, 6);
  assert.equal((await predict({ innings: 3, over: 1, bucket: '0-5' })).status, 400, 'no tie yet');
  for (let i = 0; i < 19; i++) await bowl({ runs: 0 }, 6);

  let now = await state();
  assert.deepEqual([now.complete, now.superOvers, now.innings[0].runs, now.innings[1].runs], [false, 1, 24, 24]);
  const match = (await server.call('/api/matches/demo')).body.match;
  assert.equal(match.status, 'live');
  assert.deepEqual(match.openPrediction, { run: 1, innings: 3, over: 1 });
  assert.equal((await predict({ innings: 3, over: 2, bucket: '0-5' })).status, 400);
  assert.equal((await predict({ innings: 3, over: 1, bucket: '11+' })).status, 201);
  assert.equal((await sql(url, `SELECT count(*)::int AS n FROM matches WHERE channel_id = 'demo'`))[0].n, 0);

  // Six, six, then dots; the reply manages a single.
  await bowl({ runs: 6 }, 2);
  assert.equal((await predict({ innings: 3, over: 1, bucket: '0-5' })).status, 409, 'locked');
  await bowl({ runs: 0 }, 4);
  await bowl({ runs: 1 }, 1);
  await bowl({ runs: 0 }, 5);

  now = await state();
  assert.equal(now.complete, true);
  assert.match(now.result, /^Match tied \(.+ won the Super Over\)$/);
  const [prediction] = await sql(url, 'SELECT status, points, actual FROM predictions WHERE innings = 3');
  assert.deepEqual(prediction, { status: 'scored', points: 10, actual: 12 });
  const [record] = await sql(url, `SELECT m.result, t.name AS winner FROM matches m JOIN teams t ON t.id = m.winner_team_id WHERE m.id = 'demo-1'`);
  assert.equal(record.result, now.result);
  assert.ok(now.result.includes(record.winner));
  const [figures] = await sql(url, `SELECT sum(runs)::int AS runs FROM player_match_stats WHERE match_id = 'demo-1'`);
  assert.equal(figures.runs, 48, 'super over runs are not counted');

  await simulate({});
  assert.equal((await balls()).at(-1).run, 2);
});
