// Leaderboards. A single match counts every pick; the week and all time count each fan's first
// 50 scored picks of a day, so the table rewards judgement rather than hours spent.
import { query } from '../db/pool.js';
import { HttpError } from '../http.js';

export const PERIODS = ['match', 'week', 'all'];
const DAILY_CAP = 50;
const ZONE = 'Asia/Kolkata'; // the day and the week (from Monday) are India's
const WEEK_START = `(date_trunc('week', now() AT TIME ZONE '${ZONE}') AT TIME ZONE '${ZONE}')`;

export function periodOf(value = 'all') {
  if (!PERIODS.includes(value)) throw new HttpError(400, 'period must be match, week or all');
  return value;
}

/**
 * Ranked rows. `matchId` and `run` narrow to a channel or one of its matches; `leagueId` to
 * that league's members, who are listed even before they have scored.
 */
export async function board({ period = 'all', matchId = null, run = null, leagueId = null, limit = 50 }) {
  const capped = period !== 'match';
  const { rows } = await query(
    `WITH picks AS (
       SELECT p.user_id, p.points,
              row_number() OVER (PARTITION BY p.user_id, (p.scored_at AT TIME ZONE '${ZONE}')::date
                                 ORDER BY p.scored_at, p.id) AS nth
         FROM predictions p
        WHERE p.status = 'scored'
          AND ($1::text IS NULL OR p.match_id = $1)
          AND ($2::int IS NULL OR p.run = $2)
          AND ($3::int IS NULL OR p.user_id IN (SELECT user_id FROM league_members WHERE league_id = $3))
          ${period === 'week' ? `AND p.scored_at >= ${WEEK_START}` : ''}
     ), totals AS (
       SELECT user_id, SUM(points)::int AS points, COUNT(*) FILTER (WHERE points = 10)::int AS exact,
              COUNT(*)::int AS predictions
         FROM picks ${capped ? `WHERE nth <= ${DAILY_CAP}` : ''} GROUP BY user_id
     )
     SELECT u.id AS "userId", u.name, COALESCE(t.points, 0) AS points, COALESCE(t.exact, 0) AS exact,
            COALESCE(t.predictions, 0) AS predictions
       FROM users u LEFT JOIN totals t ON t.user_id = u.id
      WHERE ${leagueId === null ? 't.user_id IS NOT NULL' : 'u.id IN (SELECT user_id FROM league_members WHERE league_id = $3)'}
      ORDER BY points DESC, exact DESC, u.id
      LIMIT $4`,
    [matchId, run, leagueId, limit]);
  return rows.map((row, i) => ({ rank: i + 1, ...row }));
}
