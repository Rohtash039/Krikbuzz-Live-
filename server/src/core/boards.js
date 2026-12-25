// Leaderboards, read from the totals that scoring keeps (core/totals.js). A single match counts
// every pick; the week and all time count each fan's first 50 scored picks of a day, so the table
// rewards judgement rather than hours spent.
import { query } from '../db/pool.js';
import { HttpError } from '../http.js';
import { THIS_WEEK } from './totals.js';

export const PERIODS = ['match', 'week', 'all'];

/** @param {any} [value] as it came in the address */
export function periodOf(value = 'all') {
  if (!PERIODS.includes(value)) throw new HttpError(400, 'period must be match, week or all');
  return value;
}

/**
 * Ranked rows. `matchId` and `run` narrow to a channel or one of its matches; `leagueId` to
 * that league's members, who are listed even before they have scored.
 */
/** @param {{ period?: string, matchId?: string | null, run?: number | null, leagueId?: number | null, limit?: number }} options */
export async function board({ period = 'all', matchId = null, run = null, leagueId = null, limit = 50 }) {
  const key = period === 'match' ? `r:${run}` : period;
  const PERIOD = `CASE $2 WHEN 'week' THEN ${THIS_WEEK} ELSE $2 END`;
  const params = [matchId ?? '*', key, limit];
  const { rows } = leagueId === null
    ? await query(
      `SELECT u.id AS "userId", u.name, t.points, t.exact, t.picks AS predictions
         FROM board_totals t JOIN users u ON u.id = t.user_id
        WHERE t.scope = $1 AND t.period = ${PERIOD}
        ORDER BY t.points DESC, t.exact DESC, t.user_id LIMIT $3`, params)
    : await query(
      `SELECT u.id AS "userId", u.name, COALESCE(t.points, 0) AS points, COALESCE(t.exact, 0) AS exact,
              COALESCE(t.picks, 0) AS predictions
         FROM league_members m JOIN users u ON u.id = m.user_id
         LEFT JOIN board_totals t ON t.user_id = u.id AND t.scope = $1 AND t.period = ${PERIOD}
        WHERE m.league_id = $4
        ORDER BY points DESC, exact DESC, u.id LIMIT $3`, [...params, leagueId]);
  return rows.map((row, i) => ({ rank: i + 1, ...row }));
}
