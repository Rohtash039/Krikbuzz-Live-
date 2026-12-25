import test from 'node:test';
import assert from 'node:assert/strict';
import { statsFrom } from '../../server/src/core/stats.js';

const picks = (...points) => points.map((p) => ({ points: p }));

test('accuracy counts exact picks; a streak is picks in a row that scored', () => {
  const stats = statsFrom(picks(10, 3, 0, 10, 10, 3));
  assert.deepEqual([stats.scored, stats.exact, stats.close, stats.points, stats.accuracy], [6, 3, 2, 36, 50]);
  assert.deepEqual([stats.streak, stats.bestStreak], [3, 3]);
  assert.equal(statsFrom(picks(10, 10, 0)).streak, 0);
});

test('badges follow from the picks, so a correction takes them back too', () => {
  assert.deepEqual(statsFrom([]).badges, []);
  assert.deepEqual(statsFrom(picks(3)).badges, ['first']);
  const long = statsFrom(picks(...Array(12).fill(10)));
  assert.deepEqual(long.badges, ['first', 'exact10', 'streak5', 'streak10']);
  const many = statsFrom(picks(...Array.from({ length: 100 }, (_, i) => (i % 2 ? 0 : 10))));
  assert.deepEqual(many.badges, ['first', 'exact10', 'exact50', 'century', 'sharp']);
});
