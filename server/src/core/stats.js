// A fan's record, worked out from their scored predictions every time it is asked for, so a
// corrected match can never leave a streak or a badge wrong.

/** @type {[string, (stats: any) => boolean][]} */
const BADGES = [
  ['first', (s) => s.scored >= 1],
  ['exact10', (s) => s.exact >= 10],
  ['exact50', (s) => s.exact >= 50],
  ['streak5', (s) => s.bestStreak >= 5],
  ['streak10', (s) => s.bestStreak >= 10],
  ['century', (s) => s.scored >= 100],
  ['sharp', (s) => s.scored >= 20 && s.accuracy >= 50], // half of them exactly right
];

export const BADGE_IDS = BADGES.map(([id]) => id);

/** `picks` in the order they were scored, each with its points (10 exact, 3 close, 0 missed). */
export function statsFrom(picks) {
  const stats = { scored: picks.length, exact: 0, close: 0, points: 0, streak: 0, bestStreak: 0 };
  for (const { points } of picks) {
    if (points === 10) stats.exact++;
    else if (points > 0) stats.close++;
    stats.points += points;
    stats.streak = points > 0 ? stats.streak + 1 : 0; // picks in a row that scored
    stats.bestStreak = Math.max(stats.bestStreak, stats.streak);
  }
  stats.accuracy = stats.scored ? Math.round((stats.exact * 100) / stats.scored) : 0;
  stats.badges = BADGES.filter(([, earned]) => earned(stats)).map(([id]) => id);
  return stats;
}
