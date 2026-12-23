// The rules the simulator never needed: scorers meet all of these.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEvent, buildState, winnerOf } from '../../shared/scorecard.js';
import { nextBall } from '../../server/src/sim/simulator.js';
import { openOver } from '../../server/src/core/predictions.js';

const A = 'Mumbai Monsoon';
const B = 'Chennai Cyclones';

/** A ball of innings 1 with striker s1 facing b1, changed as asked. */
const ball = (over = {}) => ({
  type: 'ball', run: 1, innings: 1, over: 1, battingTeam: A, bowlingTeam: B, target: null,
  striker: 's1', nonStriker: 's2', bowler: 'b1', runs: 0, extras: 0, extraType: null, wicket: null, ...over,
});
const first = (over) => buildState([ball(over)]).innings[0];
const wicket = (kind, playerOut = 's1', fielder = null) => ({ wicket: { kind, playerOut, fielder } });

test('byes and wides worth more than one', () => {
  const wides = first({ extraType: 'wide', extras: 3 });
  assert.deepEqual([wides.runs, wides.extras.wide, wides.bowlers.b1.runs, wides.legalBalls], [3, 3, 3, 0]);
  assert.equal(wides.striker, 's1', 'two were run, so ends are as they were');
  const byes = first({ extraType: 'bye', extras: 3 });
  assert.deepEqual([byes.runs, byes.extras.bye, byes.bowlers.b1.runs, byes.striker], [3, 3, 0, 's2']);
});

test('byes off a no-ball: the bowler is charged the penalty only', () => {
  const inn = first({ extraType: 'noball', extras: 3, breakdown: { noball: 1, bye: 2 } });
  assert.deepEqual([inn.runs, inn.extras.noball, inn.extras.bye, inn.extras.total, inn.bowlers.b1.runs], [3, 1, 2, 3, 1]);
  assert.equal(inn.striker, 's1');
  assert.equal(first({ extraType: 'noball', extras: 2, breakdown: { noball: 1, legbye: 1 } }).striker, 's2');
});

test('four run is not a four', () => {
  assert.equal(first({ runs: 4 }).batters.s1.fours, 1);
  assert.equal(first({ runs: 4, boundary: false }).batters.s1.fours, 0);
});

test('only the right dismissals are credited to the bowler', () => {
  for (const kind of ['bowled', 'caught', 'lbw', 'stumped', 'hitwicket']) {
    assert.equal(first(wicket(kind, 's1', 'f')).bowlers.b1.wickets, 1, kind);
  }
  for (const kind of ['runout', 'obstructing', 'hittwice']) {
    const inn = first(wicket(kind, 's1', 'f'));
    assert.deepEqual([inn.wickets, inn.bowlers.b1.wickets], [1, 0], kind);
  }
  assert.equal(first(wicket('hitwicket')).batters.s1.howOut, 'hit wicket b b1');
});

test('the non-striker can be run out, with the run completed first counting', () => {
  const inn = first({ runs: 1, ...wicket('runout', 's2', 'f') });
  assert.deepEqual([inn.runs, inn.batters.s2.out, inn.batters.s1.out], [1, true, false]);
  assert.deepEqual([inn.striker, inn.nonStriker], [null, 's1']);
});

test('retired hurt is not a wicket; retired out and timed out are', () => {
  const state = buildState([ball()]);
  applyEvent(state, { type: 'retire', run: 1, innings: 1, player: 's2', kind: 'hurt' });
  let inn = state.innings[0];
  assert.deepEqual([inn.wickets, inn.batters.s2.out, inn.batters.s2.retired, inn.nonStriker], [0, false, true, null]);
  applyEvent(state, ball({ striker: 's1', nonStriker: 's2' }));
  assert.equal(state.innings[0].batters.s2.retired, false, 'back at the crease');
  applyEvent(state, { type: 'retire', run: 1, innings: 1, player: 's1', kind: 'out' });
  applyEvent(state, { type: 'retire', run: 1, innings: 1, player: 's3', kind: 'timedout' });
  inn = state.innings[0];
  assert.deepEqual([inn.wickets, inn.batters.s1.howOut, inn.batters.s3.howOut, inn.bowlers.b1.wickets], [2, 'retired out', 'timed out', 0]);
  assert.equal(inn.fallOfWickets.length, 2);
});

test('a no-ball makes the next legal delivery a free hit, carried over a wide', () => {
  const state = buildState([ball({ extraType: 'noball', extras: 1 })]);
  assert.equal(state.innings[0].freeHit, true);
  applyEvent(state, ball({ extraType: 'wide', extras: 1 }));
  assert.equal(state.innings[0].freeHit, true);
  applyEvent(state, ball());
  assert.equal(state.innings[0].freeHit, false);
});

test('penalty runs are added without a delivery', () => {
  const state = buildState([ball()]);
  applyEvent(state, { type: 'penalty', run: 1, innings: 1, runs: 5 });
  const inn = state.innings[0];
  assert.deepEqual([inn.runs, inn.extras.penalty, inn.extras.total, inn.legalBalls], [5, 5, 5, 1]);
});

test('reduced overs shorten the innings and can reset the target', () => {
  const over = (n, extra) => Array.from({ length: n }, () => ball({ runs: 1, ...extra }));
  const short = buildState(over(6, { maxOvers: 1 }));
  assert.deepEqual([short.innings[0].maxOvers, short.innings[0].complete], [1, true]);

  const state = buildState(over(6));
  applyEvent(state, { type: 'revise', run: 1, maxOvers: 2 });
  assert.equal(state.innings[0].ballsRemaining, 6);
  for (const b of over(6, { over: 2 })) applyEvent(state, b);
  assert.equal(state.innings[0].complete, true);
  const chase = { innings: 2, battingTeam: B, bowlingTeam: A, target: 13 };
  applyEvent(state, ball(chase));
  applyEvent(state, { type: 'revise', run: 1, maxOvers: 1, target: 8 });
  assert.deepEqual([state.innings[1].maxOvers, state.innings[1].target, state.innings[1].requiredRuns], [1, 8, 8]);
});

test('an abandoned match has no winner', () => {
  const state = buildState([ball()]);
  applyEvent(state, { type: 'status', run: 1, status: 'abandoned' });
  assert.deepEqual([state.complete, state.abandoned, state.result, winnerOf(state)], [true, true, 'Match abandoned', null]);
});

/** One-over innings: `runs` off the first five balls, then a dot, so ties are easy to make. */
const innings = (number, runs, batting, extra = {}) => Array.from({ length: 6 }, (_, i) => ball({
  innings: number, battingTeam: batting, bowlingTeam: batting === A ? B : A, runs: i ? 0 : runs,
  superOver: true, maxOvers: 1, ...extra,
}));
const tied = () => [...innings(1, 4, A), ...innings(2, 4, B, { target: 5 })];

test('a tied match waits for a super over; without the rule it is just a tie', () => {
  const state = buildState(tied());
  assert.deepEqual([state.complete, state.result, state.superOvers], [false, null, 1]);
  const old = buildState(tied().map(({ superOver, ...b }) => b));
  assert.deepEqual([old.complete, old.result, winnerOf(old)], [true, 'Match tied', null]);
});

test('the super over decides it, and repeats while still tied', () => {
  const state = buildState([...tied(), ...innings(3, 2, B), ...innings(4, 2, A, { target: 3 })]);
  assert.deepEqual([state.complete, state.superOvers], [false, 2]);
  assert.deepEqual([state.innings[2].maxOvers, state.innings[2].maxWickets], [1, 2]);
  for (const b of [...innings(5, 6, A), ...innings(6, 1, B, { target: 7 })]) applyEvent(state, b);
  assert.equal(state.complete, true);
  assert.equal(state.result, `Match tied (${A} won the Super Over)`);
  assert.equal(winnerOf(state), A);
});

test('two wickets end a super over', () => {
  const state = buildState([...tied(), ball({ innings: 3, battingTeam: B, bowlingTeam: A, superOver: true, ...wicket('bowled') }),
    ball({ innings: 3, battingTeam: B, bowlingTeam: A, superOver: true, striker: 's3', ...wicket('bowled', 's3') })]);
  assert.equal(state.innings[2].complete, true);
});

test('the simulator bowls a super over by the rules', () => {
  const secret = Buffer.alloc(32, 1);
  let state = buildState([...tied()]);
  const seen = {};
  for (let guard = 0; guard < 200 && !state.complete; guard++) {
    const next = nextBall(state, {}, secret);
    const prior = state.innings[next.innings - 1];
    if (prior?.freeHit && next.wicket) assert.equal(next.wicket.kind, 'runout');
    seen[next.innings] ??= next;
    applyEvent(state, next);
  }
  assert.ok(state.complete);
  // The side that batted second goes first; the order swaps if it has to be repeated.
  assert.deepEqual([seen[3].battingTeam, seen[4].battingTeam, seen[4].target !== null], [B, A, true]);
  if (seen[5]) {
    assert.equal(seen[5].battingTeam, A);
    assert.notEqual(seen[5].bowler, seen[4].bowler, 'nobody bowls two super overs running');
  }
});

test('a free hit can only be a run out in the simulator', () => {
  let state = buildState([nextBall(null, { extraType: 'noball' }, Buffer.alloc(32, 2))]);
  for (let i = 0; i < 40; i++) {
    const next = nextBall(state, { wicket: true }, Buffer.alloc(32, i));
    assert.equal(next.wicket.kind, 'runout');
  }
});

test('the open over follows a super over, and a one-off match then has none', () => {
  const state = buildState(tied());
  assert.deepEqual(openOver(state), { run: 1, innings: 3, over: 1 });
  applyEvent(state, ball({ innings: 3, battingTeam: B, bowlingTeam: A, superOver: true }));
  assert.deepEqual(openOver(state), { run: 1, innings: 4, over: 1 });
  applyEvent(state, ball({ innings: 4, battingTeam: A, bowlingTeam: B, superOver: true, target: 1, runs: 1 }));
  assert.deepEqual(openOver(state), { run: 2, innings: 1, over: 1 });
  assert.equal(openOver(state, false), null);
});

test('announcing the bowler closes that over, even before the first ball', () => {
  const announce = (over, bowler = 'b1') => ({ type: 'over_start', run: 1, innings: 1, over, bowler });
  const state = applyEvent(null, announce(1));
  assert.deepEqual(openOver(state), { run: 1, innings: 1, over: 2 });
  assert.equal(state.nextOver.bowler, 'b1');
  for (let i = 0; i < 6; i++) applyEvent(state, ball());
  assert.deepEqual(openOver(state), { run: 1, innings: 1, over: 2 });
  applyEvent(state, announce(2, 'b2'));
  assert.deepEqual(openOver(state), { run: 1, innings: 1, over: 3 });
});

test('a change of bowler during an over takes over from there', () => {
  const state = buildState([ball()]);
  applyEvent(state, { type: 'over_start', run: 1, innings: 1, over: 1, bowler: 'b9' });
  assert.equal(state.innings[0].bowler, 'b9');
});
