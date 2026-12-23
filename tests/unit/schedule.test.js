import test from 'node:test';
import assert from 'node:assert/strict';
import { TEAMS, FIXTURES, fixtureFor } from '../../server/src/sim/players.js';
import { nextBall } from '../../server/src/sim/simulator.js';
import { buildState, applyBall } from '../../shared/scorecard.js';

test('a season is a full round robin, five rounds with every team in each', () => {
  assert.equal(FIXTURES.length, 15);
  const pairs = new Set(FIXTURES.map((f) => [...f].sort().join(' v ')));
  assert.equal(pairs.size, 15);
  for (let round = 0; round < 5; round++) {
    assert.equal(new Set(FIXTURES.slice(round * 3, round * 3 + 3).flat()).size, 6, `round ${round + 1}`);
  }
  assert.deepEqual(fixtureFor(16), fixtureFor(1));
  assert.ok(FIXTURES.flat().every((name) => TEAMS[name]));
});

test('the first round is the three fixtures the demo always played', () => {
  assert.deepEqual([1, 2, 3].map(fixtureFor), [
    ['Mumbai Monsoon', 'Chennai Cyclones'],
    ['Delhi Falcons', 'Kolkata Comets'],
    ['Bengaluru Blazers', 'Punjab Panthers'],
  ]);
});

test('the second innings keeps the teams of the first, whatever the schedule says now', () => {
  const secret = Buffer.alloc(32, 9);
  // Run 4 is scheduled as other teams; pretend it began under the old schedule.
  let state = null;
  const balls = [];
  while (!state?.innings[0]?.complete) {
    const ball = { ...nextBall(state, { run: 4 }, secret) };
    balls.push(ball);
    state = applyBall(state, ball);
  }
  const [batting, bowling] = ['Punjab Panthers', 'Mumbai Monsoon'];
  const started = buildState(balls.map((b) => ({ ...b, battingTeam: batting, bowlingTeam: bowling })));
  const next = nextBall(started, {}, secret);
  assert.equal(next.battingTeam, bowling);
  assert.equal(next.bowlingTeam, batting);
  assert.ok(TEAMS[bowling].includes(next.striker));
});
