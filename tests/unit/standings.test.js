import test from 'node:test';
import assert from 'node:assert/strict';
import { standings } from '../../server/src/core/standings.js';

const inn = (battingTeam, runs, legalBalls, wickets = 0) => ({ battingTeam, runs, legalBalls, wickets, maxOvers: 20, maxWickets: 10 });
const match = (winner, innings, status = 'completed') => ({ status, winner, teams: ['A', 'B'], scorecard: { innings } });

test('two points for a win, one each for a tie or no result', () => {
  const table = standings([
    match('A', [inn('A', 200, 120), inn('B', 150, 120)]),
    match(null, [inn('A', 100, 120), inn('B', 100, 120)]),
    match(null, [], 'abandoned'),
  ]);
  assert.deepEqual(table.map((r) => [r.team, r.played, r.won, r.lost, r.tied, r.noResult, r.points]), [
    ['A', 3, 1, 0, 1, 1, 4],
    ['B', 3, 0, 1, 1, 1, 2],
  ]);
});

test('net run rate uses the full overs for a side bowled out, and ignores super overs', () => {
  const [first, second] = standings([match('A', [
    inn('A', 160, 120), inn('B', 80, 60, 10), inn('B', 30, 6), inn('A', 31, 5),
  ])]);
  assert.equal(first.netRunRate, 4); // 160/20 - 80/20
  assert.equal(second.netRunRate, -4);
});

test('level on points, the better net run rate goes first', () => {
  const table = standings([
    { status: 'completed', winner: 'C', teams: ['C', 'D'], scorecard: { innings: [inn('C', 200, 120), inn('D', 100, 120)] } },
    match('A', [inn('A', 130, 120), inn('B', 120, 120)]),
  ]);
  assert.deepEqual(table.map((r) => r.team), ['C', 'A', 'B', 'D']);
});
