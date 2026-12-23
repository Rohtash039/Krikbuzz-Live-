import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { freshDb, dropDb, sql } from '../helpers/db.js';
import { startServer, waitFor } from '../helpers/server.js';
import { buildState } from '../../shared/scorecard.js';

const url = await freshDb('scorer');
const server = await startServer(url, { SIM_ENABLED: 'false' });
const second = await startServer(url, { SIM_ENABLED: 'false' });
after(async () => {
  await server.stop();
  await second.stop();
  await dropDb('scorer');
});

const admin = await server.adminToken();
const as = (token) => (method, path, body) => server.call(path, { method, token, body });
const boss = as(admin);
const fan = (await server.call('/api/auth/signup', { body: { email: 'f@krik.dev', password: 'secret123', name: 'Fay' } })).body;
const predict = (id, body) => server.call(`/api/matches/${id}/predictions`, { token: fan.token, body });

const teams = await sql(url, 'SELECT t.id, t.name, array_agg(p.id ORDER BY p.position) AS ids, array_agg(p.name ORDER BY p.position) AS names FROM teams t JOIN players p ON p.team_id = t.id GROUP BY t.id ORDER BY t.id LIMIT 2');
const [home, away] = teams;
const bat = home.names;
const field = away.names;

/** A started match between the first two teams, home batting. */
async function newMatch(maxOvers = 20) {
  const made = await boss('POST', '/api/admin/matches', { teamAId: home.id, teamBId: away.id, venue: 'Test Ground', maxOvers, source: 'manual' });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const id = made.body.id;
  const started = await boss('PATCH', `/api/admin/matches/${id}`, { action: 'start', xiA: home.ids, xiB: away.ids, battingFirst: home.id });
  assert.equal(started.status, 200, JSON.stringify(started.body));
  const list = (await server.call('/api/matches')).body.matches;
  assert.equal(list.find((m) => m.id === id)?.status, 'live', 'listed as soon as it starts');
  return id;
}

/** Sends one entry, filling in the sequence number the scorer is looking at. */
async function send(id, entry, expectedSeq) {
  const seq = expectedSeq ?? (await sql(url, 'SELECT last_seq FROM matches WHERE id = $1', [id]))[0].last_seq;
  return boss('POST', `/api/matches/${id}/events`, { expectedSeq: seq, ...entry });
}
async function ok(id, entry) {
  const res = await send(id, entry);
  assert.equal(res.status, 200, `${JSON.stringify(entry)} -> ${JSON.stringify(res.body)}`);
  return res.body.event;
}
const correct = async (id, target, replacement) => {
  const [{ last_seq }] = await sql(url, 'SELECT last_seq FROM matches WHERE id = $1', [id]);
  return boss('POST', `/api/matches/${id}/corrections`, { expectedSeq: last_seq, target, replacement });
};
const scorecard = async (id, on = server) => (await on.call(`/api/matches/${id}/scorecard`)).body;
const opening = { striker: bat[0], nonStriker: bat[1], bowler: field[10] };

test('only admins score, and only matches scored by hand', async () => {
  const id = await newMatch();
  assert.equal((await as(fan.token)('POST', `/api/matches/${id}/events`, {})).status, 403);
  assert.equal((await boss('POST', '/api/matches/demo/events', { expectedSeq: 0, type: 'ball', runs: 1 })).status, 409);
  assert.equal((await boss('POST', `/api/matches/${id}/simulate`, {})).status, 409);
});

test('an over, scored: the lock, the extras, a wicket and the rules', async () => {
  const id = await newMatch();
  assert.equal((await predict(id, { innings: 1, over: 1, bucket: '11+' })).status, 201);
  await ok(id, { type: 'over_start', bowler: field[10] });
  assert.equal((await predict(id, { innings: 1, over: 1, bucket: '0-5' })).status, 409, 'locked before the first ball');

  await ok(id, { type: 'ball', ...opening, runs: 1 });
  const stale = await send(id, { type: 'ball', runs: 4 }, 1);
  assert.equal(stale.status, 409, 'a second tap with the old number is refused');
  await ok(id, { type: 'ball', runs: 4 });
  await ok(id, { type: 'ball', extraType: 'wide', runs: 2 });
  await ok(id, { type: 'ball', extraType: 'noball', byes: 1 });
  assert.equal((await send(id, { type: 'ball', wicket: { kind: 'bowled' } })).status, 400, 'it is a free hit');
  await ok(id, { type: 'ball', runs: 0 });
  assert.equal((await send(id, { type: 'ball', runs: 0, striker: 'Nobody' })).status, 400);
  const [s] = (await scorecard(id)).state.innings;
  await ok(id, { type: 'ball', wicket: { kind: 'caught', fielder: field[0] } });
  assert.equal((await send(id, { type: 'ball', runs: 1 })).status, 400, 'a new batter is needed');
  await ok(id, { type: 'ball', striker: bat[2], nonStriker: s.nonStriker, runs: 0 });
  await ok(id, { type: 'ball', runs: 6 });

  let inn = (await scorecard(id)).state.innings[0];
  assert.deepEqual([inn.runs, inn.wickets, inn.legalBalls, inn.extras.total], [16, 1, 6, 5]);
  assert.equal((await send(id, { type: 'over_start', bowler: field[10] })).status, 400, 'not two overs running');
  await ok(id, { type: 'over_start', bowler: field[9] });
  const [first] = await sql(url, 'SELECT status, actual FROM predictions WHERE match_id = $1', [id]);
  assert.deepEqual(first, { status: 'scored', actual: 16 });
  const match = (await server.call(`/api/matches/${id}`)).body.match;
  assert.equal(match.status, 'live');
  assert.deepEqual(match.openPrediction, { run: 1, innings: 1, over: 3 }, 'over 2 closed when its bowler was named');
});

test('a correction is a new event: scorecard, predictions and open screens follow', async () => {
  const id = await newMatch();
  await predict(id, { innings: 1, over: 1, bucket: '0-5' });
  await ok(id, { type: 'over_start', bowler: field[10] });
  const one = await ok(id, { type: 'ball', ...opening, runs: 1 });
  for (let i = 0; i < 5; i++) await ok(id, { type: 'ball', runs: 1 });
  const points = async () => (await sql(url, 'SELECT status, actual, points FROM predictions WHERE match_id = $1', [id]))[0];
  assert.deepEqual(await points(), { status: 'scored', actual: 6, points: 3 });

  const seen = [];
  const ws = new WebSocket(`${server.base.replace('http', 'ws')}/ws?matchId=${id}`);
  ws.on('message', (raw) => seen.push(JSON.parse(raw)));
  await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });

  const res = await correct(id, one.seq, { type: 'ball', ...opening, runs: 0 });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  await waitFor(() => seen.find((m) => m.type === 'correction'));
  ws.close();
  assert.deepEqual(await points(), { status: 'scored', actual: 5, points: 10 });
  const after = await scorecard(id);
  assert.equal(after.state.innings[0].runs, 5);
  assert.equal(after.recentBalls[1].striker, bat[0], 'no run was taken, so the same batter faced the next ball');

  const log = (await server.call(`/api/matches/${id}/balls?since=0`)).body;
  assert.equal(log.balls[0].runs, 1, 'the log still says what was entered');
  assert.deepEqual(log.events.map((e) => e.type), ['over_start', 'correction']);
  assert.deepEqual(buildState(after.recentBalls).innings[0].runs, 5);

  // Taking back the over's last ball un-scores the prediction, but the over stays locked.
  assert.equal((await correct(id, log.balls.at(-1).seq, null)).status, 200);
  assert.deepEqual(await points(), { status: 'pending', actual: null, points: 0 });
  assert.equal((await predict(id, { innings: 1, over: 1, bucket: '6-10' })).status, 409);
});

test('an impossible correction changes nothing', async () => {
  const id = await newMatch();
  const out = await ok(id, { type: 'ball', ...opening, wicket: { kind: 'bowled' } });
  await ok(id, { type: 'ball', striker: bat[2], nonStriker: bat[1], runs: 0 });
  const [{ last_seq }] = await sql(url, 'SELECT last_seq FROM matches WHERE id = $1', [id]);
  assert.equal((await correct(id, out.seq, { type: 'ball', ...opening, runs: 0 })).status, 409);
  assert.equal((await sql(url, 'SELECT last_seq FROM matches WHERE id = $1', [id]))[0].last_seq, last_seq);
});

test('a one-over match ends, is recorded, and undo reopens it', async () => {
  const id = await newMatch(1);
  await ok(id, { type: 'ball', ...opening, runs: 1 });
  for (let i = 0; i < 5; i++) await ok(id, { type: 'ball', runs: 0 });
  assert.equal((await server.call(`/api/matches/${id}`)).body.match.status, 'innings_break');
  const winning = await ok(id, { type: 'ball', striker: field[0], nonStriker: field[1], bowler: bat[10], runs: 4 });
  const row = async () => (await sql(url, 'SELECT status, result, completed_at IS NOT NULL AS done FROM matches WHERE id = $1', [id]))[0];
  assert.deepEqual(await row(), { status: 'completed', result: `${away.name} won by 10 wickets`, done: true });
  const figures = async () => (await sql(url, 'SELECT count(*)::int AS n FROM player_match_stats WHERE match_id = $1', [id]))[0].n;
  assert.equal(await figures(), 22);
  assert.equal((await send(id, { type: 'ball', runs: 1 })).status, 409);

  assert.equal((await correct(id, winning.seq, null)).status, 200);
  assert.deepEqual(await row(), { status: 'innings_break', result: null, done: false });
  assert.equal(await figures(), 0);
  await ok(id, { type: 'ball', striker: field[0], nonStriker: field[1], bowler: bat[10], runs: 0 });
});

test('retirements, reduced overs, penalties and abandoning', async () => {
  const id = await newMatch();
  await ok(id, { type: 'ball', ...opening, runs: 0 });
  await ok(id, { type: 'retire', player: bat[1], kind: 'hurt' });
  await ok(id, { type: 'ball', striker: bat[0], nonStriker: bat[2], runs: 0 });
  await ok(id, { type: 'penalty', runs: 5 });
  await ok(id, { type: 'revise', maxOvers: 5 });
  let { state } = await scorecard(id);
  assert.deepEqual([state.innings[0].runs, state.innings[0].maxOvers, state.innings[0].ballsRemaining], [5, 5, 28]);
  assert.equal((await predict(id, { innings: 1, over: 6, bucket: '0-5' })).status, 400);
  await ok(id, { type: 'status', status: 'abandoned' });
  ({ state } = await scorecard(id));
  assert.equal(state.result, 'Match abandoned');
  assert.equal((await server.call(`/api/matches/${id}`)).body.match.status, 'abandoned');
});

test('another instance without Redis shows the scorer\'s balls and corrections', async () => {
  const id = await newMatch();
  const one = await ok(id, { type: 'ball', ...opening, runs: 4 });
  await waitFor(async () => (await second.call(`/api/matches/${id}`)).body?.match.lastSeq === one.seq);
  await correct(id, one.seq, { type: 'ball', ...opening, runs: 6 });
  await waitFor(async () => (await scorecard(id, second)).state?.innings[0].runs === 6);
});

test('the provider stub replays a local file through the same path', async () => {
  const id = await newMatch();
  const file = join(tmpdir(), `provider-${Date.now()}.json`);
  writeFileSync(file, JSON.stringify({
    deliveries: [
      { batter: bat[0], partner: bat[1], bowler: field[10], batRuns: 4 },
      { extra: { type: 'wide', runs: 0 } },
      { out: { kind: 'lbw' } },
    ],
  }));
  execFileSync(process.execPath, ['scripts/replay-provider.js', id, file], {
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, DATABASE_URL: url },
  });
  rmSync(file);
  await waitFor(async () => (await scorecard(id)).state?.innings[0].wickets === 1);
  assert.equal((await scorecard(id)).state.innings[0].runs, 5);
});

test('every entry and correction is audited', async () => {
  const actions = new Set((await sql(url, 'SELECT action FROM audit_log')).map((r) => r.action));
  for (const action of ['match.create', 'match.start', 'match.event', 'match.correct']) assert.ok(actions.has(action), action);
});

test('a scored super over holds its batters and bowlers to the rules', async () => {
  const id = await newMatch(1);
  const over = async (striker, nonStriker, bowler, first = 4) => {
    await ok(id, { type: 'ball', striker, nonStriker, bowler, runs: first });
    for (let i = 0; i < 5; i++) await ok(id, { type: 'ball', runs: 0 });
  };
  await over(bat[0], bat[1], field[10]);
  await over(field[0], field[1], bat[10]);
  assert.equal((await server.call(`/api/matches/${id}`)).body.match.status, 'innings_break', 'tied: a super over is due');

  // Super over 1: the side that batted second goes first and loses a batter. Level again.
  await ok(id, { type: 'ball', striker: field[0], nonStriker: field[1], bowler: bat[9], wicket: { kind: 'bowled' } });
  for (let i = 0; i < 5; i++) await ok(id, { type: 'ball', ...(i === 0 && { striker: field[2], nonStriker: field[1] }), runs: 0 });
  await over(bat[0], bat[1], field[9], 0);

  // Super over 2: the order swaps, the batter who was out stays out, and the bowler changes.
  const out = await send(id, { type: 'ball', striker: bat[0], nonStriker: bat[1], bowler: field[9], runs: 0 });
  assert.equal(out.status, 400, 'bowled the last super over');
  await over(bat[0], bat[1], field[8]);
  const barred = await send(id, { type: 'ball', striker: field[0], nonStriker: field[1], bowler: bat[8], runs: 0 });
  assert.match(barred.body.error, /earlier super over/);
  await ok(id, { type: 'ball', striker: field[1], nonStriker: field[2], bowler: bat[8], runs: 6 });
  const { state } = await scorecard(id);
  assert.equal(state.result, `${away.name} won the Super Over`.replace(/^/, 'Match tied (') + ')');
});
