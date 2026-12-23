// A scorer's mistake is put right by a new event; the old ones stay in the log.
import test from 'node:test';
import assert from 'node:assert/strict';
import { replay, Impossible } from '../../shared/corrections.js';

const A = 'Mumbai Monsoon';
const B = 'Chennai Cyclones';
let seq = 0;
const ball = (over = {}) => ({
  type: 'ball', seq: ++seq, run: 1, innings: 1, over: 1, ball: 1, battingTeam: A, bowlingTeam: B, target: null,
  striker: 's1', nonStriker: 's2', bowler: 'b1', runs: 0, extras: 0, extraType: null, wicket: null, ...over,
});
const fix = (target, replacement) => ({ type: 'correction', seq: ++seq, run: 1, target: target.seq, replacement });
const log = (...balls) => { seq = 100; return balls; };
const fresh = () => { seq = 0; };

test('changing the runs works out again who faced what came after', () => {
  fresh();
  const one = ball({ runs: 1 });
  const next = ball({ striker: 's2', nonStriker: 's1', runs: 4 });
  const { state, events } = replay([one, next, fix(one, { ...one, runs: 2 })]);
  assert.deepEqual([events[1].striker, events[1].nonStriker], ['s1', 's2']);
  const inn = state.innings[0];
  assert.deepEqual([inn.runs, inn.batters.s1.runs, inn.batters.s2.runs], [6, 6, 0]);
  assert.equal(next.striker, 's2', 'the log itself is untouched');
  const told = replay([{ ...one }, { ...next, commentary: 's2 finds the rope.' }, fix(one, { ...one, runs: 2 })]);
  assert.equal(told.events[1].commentary, 'b1 to s1.', 'no line naming the wrong batter');
});

test('a striker the scorer set by hand stays', () => {
  fresh();
  const one = ball({ runs: 1 });
  const next = ball({ striker: 's2', nonStriker: 's1', runs: 4, strikerSet: true });
  assert.equal(replay([one, next, fix(one, { ...one, runs: 2 })]).events[1].striker, 's2');
});

test('a wide that was really a dot renumbers the balls after it', () => {
  fresh();
  const wide = ball({ extraType: 'wide', extras: 1 });
  const rest = Array.from({ length: 6 }, (_, i) => ball({ ball: i + 1 }));
  const { state, events } = replay([wide, ...rest, fix(wide, { ...wide, extraType: null, extras: 0 })]);
  assert.deepEqual([events.at(-1).over, events.at(-1).ball], [2, 1]);
  assert.equal(state.innings[0].legalBalls, 7);
});

test('the latest correction of a ball wins, and null takes it back', () => {
  fresh();
  const one = ball({ runs: 1 });
  assert.equal(replay([one, fix(one, { ...one, runs: 2 }), fix(one, { ...one, runs: 6 })]).state.innings[0].runs, 6);
  const two = ball({ striker: 's2', nonStriker: 's1', runs: 3 });
  const undone = replay([one, two, fix(two, null)]);
  assert.deepEqual([undone.state.innings[0].runs, undone.events.length], [1, 1]);
});

test('a change that makes a later ball impossible is refused', () => {
  fresh();
  const out = ball({ wicket: { kind: 'bowled', playerOut: 's1', fielder: null } });
  const next = ball({ striker: 's3' });
  assert.throws(() => replay([out, next, fix(out, { ...out, wicket: null })]), Impossible);
  // A batter who is out cannot come back later either.
  const again = ball({ striker: 's3', runs: 1 });
  assert.throws(() => replay([again, ball({ striker: 's2', nonStriker: 's3', ball: 2 }),
    fix(again, { ...again, wicket: { kind: 'runout', playerOut: 's2', fielder: 'f' }, runs: 0 })]), Impossible);
});

test('undoing the winning run reopens the match', () => {
  fresh();
  const first = ball({ runs: 1, maxOvers: 1 });
  const rest = Array.from({ length: 5 }, (_, i) => ball({ ball: i + 2, striker: 's2', nonStriker: 's1', maxOvers: 1 }));
  const chase = ball({ innings: 2, battingTeam: B, bowlingTeam: A, target: 2, runs: 4, maxOvers: 1 });
  assert.equal(replay([first, ...rest, chase]).state.complete, true);
  const { state } = replay([first, ...rest, chase, fix(chase, null)]);
  assert.deepEqual([state.complete, state.result], [false, null]);
});
