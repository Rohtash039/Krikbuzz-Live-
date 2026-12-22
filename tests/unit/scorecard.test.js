import test from 'node:test';
import assert from 'node:assert/strict';
import { applyBall, buildState, oversText } from '../../shared/scorecard.js';
import { nextBall } from '../../server/src/sim/simulator.js';

const ball = (over = {}) => ({
  run: 1, innings: 1, over: 1, ball: 1, battingTeam: 'A', bowlingTeam: 'B', target: null,
  striker: 'S', nonStriker: 'N', bowler: 'X', runs: 0, extras: 0, extraType: null, wicket: null,
  ...over,
  total: (over.runs ?? 0) + (over.extras ?? 0),
  legal: over.extraType !== 'wide' && over.extraType !== 'noball',
});

test('wides and no-balls add runs but are not legal balls', () => {
  const inn = buildState([
    ball({ extraType: 'wide', extras: 1 }),
    ball({ extraType: 'noball', extras: 1, runs: 4 }),
    ball({ runs: 1 }),
  ]).innings[0];
  assert.equal(inn.runs, 7);
  assert.equal(inn.overs, '0.1');
  assert.equal(inn.runRate, 42);
  assert.equal(inn.batters.S.balls, 2, 'a no-ball is faced, a wide is not');
  assert.equal(inn.bowlers.X.runs, 7);
});

test('byes are extras and are not charged to the bowler', () => {
  const inn = buildState([ball({ extraType: 'legbye', extras: 1 })]).innings[0];
  assert.equal(inn.runs, 1);
  assert.equal(inn.bowlers.X.runs, 0);
  assert.equal(inn.batters.S.runs, 0);
  assert.equal(inn.striker, 'N', 'odd runs swap strike');
});

test('strike swaps on odd runs and again at the end of the over', () => {
  const balls = Array.from({ length: 5 }, () => ball());
  balls.push(ball({ runs: 1, ball: 6 }));
  const inn = buildState(balls).innings[0];
  assert.equal(inn.overs, '1.0');
  assert.equal(inn.striker, 'S');
  assert.deepEqual(inn.lastOver, { over: 1, runs: 1, bowler: 'X' });
});

test('run outs are not credited to the bowler', () => {
  const inn = buildState([
    ball({ wicket: { kind: 'bowled', playerOut: 'S' } }),
    ball({ striker: 'T', wicket: { kind: 'runout', playerOut: 'T', fielder: 'F' } }),
  ]).innings[0];
  assert.equal(inn.wickets, 2);
  assert.equal(inn.bowlers.X.wickets, 1);
  assert.equal(inn.striker, null);
});

test('a completed chase ends the match, and a new run resets it', () => {
  const first = ball({ runs: 4 });
  const chase = ball({ innings: 2, battingTeam: 'B', bowlingTeam: 'A', target: 5, runs: 6 });
  let state = buildState([first, chase]);
  assert.equal(state.complete, true);
  assert.equal(state.result, 'B won by 10 wickets');
  state = applyBall(state, ball({ run: 2 }));
  assert.equal(state.run, 2);
  assert.equal(state.innings.length, 1);
});

test('overs are written in cricket notation', () => {
  assert.equal(oversText(0), '0.0');
  assert.equal(oversText(27), '4.3');
});

test('the simulator plays valid, repeatable matches', () => {
  const play = (run) => {
    const balls = [];
    let state = null;
    while (!state?.complete) {
      const next = nextBall(state, { run }, Buffer.alloc(32, 7));
      balls.push(next);
      state = applyBall(state, next);
    }
    return { balls, state };
  };
  for (const run of [1, 2, 3]) {
    const { balls, state } = play(run);
    assert.deepEqual(play(run).balls, balls);
    for (const inn of state.innings) {
      assert.ok(inn.wickets <= 10 && inn.legalBalls <= 120);
      assert.equal(inn.runs, Object.values(inn.batters).reduce((s, b) => s + b.runs, 0) + inn.extras.total);
      const overs = Object.values(inn.bowlers).map((b) => b.legalBalls);
      assert.ok(Math.max(...overs) <= 24, 'no bowler exceeds four overs');
    }
  }
});

test('a match cannot be predicted from an earlier one: only its own secret reproduces it', () => {
  const play = (run, secret) => {
    const balls = [];
    let state = null;
    while (!state?.complete) {
      const next = nextBall(state, { run }, secret);
      balls.push(next);
      state = applyBall(state, next);
    }
    return balls.map(({ run: _, ...rest }) => rest);
  };
  const [a, b] = [Buffer.alloc(32, 1), Buffer.alloc(32, 2)];
  assert.notDeepEqual(play(4, b), play(1, a), 'same fixture, different runs');
  assert.notDeepEqual(play(1, b), play(1, a), 'the secret decides the match');
  assert.notDeepEqual(play(4, a), play(1, a), 'the run number is mixed in, so a stale secret never replays');
  assert.deepEqual(play(1, a), play(1, a));
});
