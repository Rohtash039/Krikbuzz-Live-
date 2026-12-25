import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEvent, buildState, winnerOf } from '../../shared/scorecard.js';
import { winEstimate, chaseChance } from '../../shared/winprob.js';
import { nextBall } from '../../server/src/sim/simulator.js';

const ball = (over = {}) => ({
  type: 'ball', run: 1, innings: 1, over: 1, battingTeam: 'A', bowlingTeam: 'B', target: null,
  striker: 's1', nonStriker: 's2', bowler: 'b1', runs: 0, extras: 0, extraType: null, wicket: null, ...over,
});

test('partnerships are kept, stand by stand, with who was in them', () => {
  const state = buildState([
    ball({ runs: 4 }), ball({ runs: 1 }),
    ball({ striker: 's2', nonStriker: 's1', wicket: { kind: 'bowled', playerOut: 's2', fielder: null } }),
    ball({ striker: 's3', nonStriker: 's1', runs: 6 }),
  ]);
  const inn = state.innings[0];
  assert.deepEqual(inn.partnerships, [{ runs: 5, balls: 3, pair: ['s2', 's1'], wicket: 1 }]);
  assert.deepEqual([inn.partnership.runs, inn.partnership.balls, inn.partnership.pair], [6, 1, ['s3', 's1']]);
});

test('key moments are noted as they happen: milestones, wickets and big overs', () => {
  const state = buildState(Array.from({ length: 12 }, (_, i) => ball({ runs: 6, over: Math.floor(i / 6) + 1 })));
  applyEvent(state, ball({ over: 3, wicket: { kind: 'caught', playerOut: 's1', fielder: 'f' } }));
  const kinds = state.innings[0].moments.map((m) => m.kind);
  assert.deepEqual(kinds, ['bigover', 'fifty', 'team', 'partnership', 'bigover', 'wicket']);
  const [, fifty] = state.innings[0].moments;
  assert.deepEqual([fifty.player, fifty.balls, fifty.at, fifty.score], ['s1', 9, '1.3', '54/0']);
});

test('the estimate moves the right way and is certain only when it should be', () => {
  assert.ok(chaseChance(60, 10, 50) > chaseChance(60, 10, 80));
  assert.ok(chaseChance(60, 10, 80) > chaseChance(60, 3, 80));
  assert.ok(chaseChance(60, 10, 80) > chaseChance(30, 10, 80));
  assert.equal(chaseChance(10, 5, 0), 1);
  assert.equal(chaseChance(0, 5, 2), 0);
  assert.equal(chaseChance(0, 5, 1), 0.5, 'level: a super over');
  assert.ok(chaseChance(3, 2, 40) < 1e-9, 'only wide after wide could do it');
});

test('no estimate without a ball or after the result', () => {
  assert.equal(winEstimate(null), null);
  const state = buildState([ball({ runs: 1 })]);
  const [a, b] = winEstimate(state);
  assert.deepEqual([a.team, b.team], ['A', 'B']);
  assert.ok(Math.abs(a.chance + b.chance - 1) < 1e-9);
  applyEvent(state, { type: 'status', run: 1, status: 'abandoned' });
  assert.equal(winEstimate(state), null);
});

test('against simulated matches the chance it gives is close to how often it happens', () => {
  const bins = Array.from({ length: 5 }, () => ({ said: 0, happened: 0, n: 0 }));
  for (let match = 0; match < 500; match++) {
    const secret = Buffer.alloc(32);
    secret.writeUInt32BE(match + 1);
    let state = null;
    const seen = [];
    do {
      state = applyEvent(state, nextBall(state, {}, secret));
      const inn = state.innings.at(-1);
      // A few points in each of the two innings, for the side batting.
      if (!state.complete && state.innings.length <= 2 && inn.legalBalls % 30 === 0) {
        const estimate = winEstimate(state);
        const side = estimate.find((e) => e.team === inn.battingTeam);
        seen.push(side);
      }
    } while (!state.complete);
    const winner = winnerOf(state);
    for (const { team, chance } of seen) {
      const bin = bins[Math.min(4, Math.floor(chance * 5))];
      bin.said += chance;
      bin.happened += winner === team ? 1 : winner ? 0 : 0.5;
      bin.n++;
    }
  }
  for (const [i, bin] of bins.entries()) {
    assert.ok(bin.n > 100, `bin ${i} has ${bin.n}`);
    const said = bin.said / bin.n;
    const happened = bin.happened / bin.n;
    assert.ok(Math.abs(said - happened) < 0.1, `bin ${i}: said ${said.toFixed(2)}, happened ${happened.toFixed(2)}`);
  }
});
