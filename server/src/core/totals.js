// Leaderboard totals, kept up to date as picks are scored, so reading a board never adds up the
// whole predictions table. Rows are always recalculated from the picks, never incremented, so a
// correction cannot leave them wrong.
//
// scope:  a channel id (that match's boards) or '*' (every match together, for leagues). The
//         50-a-day cap applies within a scope, so neither can be worked out from the other.
// period: 'all', 'w:<Monday>' or 'r:<run>' (one match, every pick counted).
import { query, transaction, unlimited } from '../db/pool.js';

export const ZONE = 'Asia/Kolkata'; // the day and the week (from Monday) are India's
export const DAILY_CAP = 50;
const LOCK = 727004;

const DAY = (column) => `(${column} AT TIME ZONE '${ZONE}')::date`;
const WEEK = (day) => `'w:' || to_char(date_trunc('week', ${day}::timestamp), 'YYYY-MM-DD')`;
/** The period of the week now on, as SQL. */
export const THIS_WEEK = WEEK(`(now() AT TIME ZONE '${ZONE}')`);

/**
 * One writer of totals at a time, until the transaction ends. Take it before updating any
 * prediction: then scoring and account deletion cannot wait on each other in a circle.
 */
export const lockBoards = (client) => client.query(`SELECT pg_advisory_xact_lock(${LOCK})`);

/** Takes a fan off every board, for account deletion. Call with the lock held. */
export async function forgetFan(client, userId) {
  await client.query('DELETE FROM board_days WHERE user_id = $1', [userId]);
  await client.query('DELETE FROM board_totals WHERE user_id = $1', [userId]);
}

// Every statement below starts from the same list of what changed.
const CHANGED = 'WITH k AS (SELECT * FROM unnest($1::int[], $2::date[], $3::text[], $4::int[]) AS k(user_id, day, match_id, run))';
// Each change touches its own channel and the all-matches scope.
const SCOPED = 'FROM k CROSS JOIN LATERAL (VALUES (k.match_id), (\'*\')) s(scope)';
const DAYS = `${CHANGED}, d AS (SELECT DISTINCT s.scope, k.user_id, k.day ${SCOPED})`;
const WEEKS = `${CHANGED}, w AS (SELECT DISTINCT s.scope, k.user_id, date_trunc('week', k.day::timestamp)::date AS monday ${SCOPED})`;
const PEOPLE = `${CHANGED}, p AS (SELECT DISTINCT s.scope, k.user_id ${SCOPED})`;
const RUNS = `${CHANGED}, r AS (SELECT DISTINCT match_id, run, user_id FROM k)`;
const SUMS = 'SUM(points), COUNT(*) FILTER (WHERE points = 10), COUNT(*)';
const FROM_DAYS = 'SUM(t.points), SUM(t.exact), SUM(t.picks)';

const STEPS = [
  // The days that changed, again from the picks: the first 50 of each.
  `${DAYS} DELETE FROM board_days b USING d WHERE (b.scope, b.user_id, b.day) = (d.scope, d.user_id, d.day)`,
  `${DAYS} INSERT INTO board_days (scope, user_id, day, points, exact, picks)
   SELECT d.scope, d.user_id, d.day, ${SUMS}
     FROM d CROSS JOIN LATERAL (
       SELECT points FROM predictions
        WHERE user_id = d.user_id AND status = 'scored' AND (d.scope = '*' OR match_id = d.scope)
          AND scored_at >= d.day::timestamp AT TIME ZONE '${ZONE}'
          AND scored_at < (d.day + 1)::timestamp AT TIME ZONE '${ZONE}'
        ORDER BY scored_at, id LIMIT ${DAILY_CAP}) first
    GROUP BY d.scope, d.user_id, d.day`,
  // All time, and the weeks touched, from the days.
  `${PEOPLE} DELETE FROM board_totals b USING p WHERE (b.scope, b.period, b.user_id) = (p.scope, 'all', p.user_id)`,
  `${PEOPLE} INSERT INTO board_totals (scope, period, user_id, points, exact, picks)
   SELECT p.scope, 'all', p.user_id, ${FROM_DAYS}
     FROM p JOIN board_days t ON (t.scope, t.user_id) = (p.scope, p.user_id)
    GROUP BY p.scope, p.user_id`,
  `${WEEKS} DELETE FROM board_totals b USING w WHERE (b.scope, b.period, b.user_id) = (w.scope, ${WEEK('w.monday')}, w.user_id)`,
  `${WEEKS} INSERT INTO board_totals (scope, period, user_id, points, exact, picks)
   SELECT w.scope, ${WEEK('w.monday')}, w.user_id, ${FROM_DAYS}
     FROM w JOIN board_days t ON (t.scope, t.user_id) = (w.scope, w.user_id) AND t.day >= w.monday AND t.day < w.monday + 7
    GROUP BY w.scope, w.monday, w.user_id`,
  // Single matches count every pick.
  `${RUNS} DELETE FROM board_totals b USING r WHERE (b.scope, b.period, b.user_id) = (r.match_id, 'r:' || r.run, r.user_id)`,
  `${RUNS} INSERT INTO board_totals (scope, period, user_id, points, exact, picks)
   SELECT r.match_id, 'r:' || r.run, r.user_id, ${SUMS}
     FROM r JOIN predictions q ON (q.user_id, q.match_id, q.run) = (r.user_id, r.match_id, r.run) AND q.status = 'scored'
    GROUP BY r.match_id, r.run, r.user_id`,
];

/**
 * Recalculates every total that these picks count towards. Each is { userId, day, matchId, run },
 * `day` being the India date the pick was scored on. Call inside the transaction that changed them.
 */
export async function refresh(client, picks) {
  if (!picks.length) return;
  await lockBoards(client);
  const lists = ['userId', 'day', 'matchId', 'run'].map((key) => picks.map((pick) => pick[key]));
  for (const step of STEPS) await client.query(step, lists);
}

/** The columns `refresh` needs, for a RETURNING or SELECT on predictions. */
export const PICKED = `user_id AS "userId", ${DAY('scored_at')}::text AS day`;

/** Throws the totals away and adds them up again, a few fans at a time so balls never wait long. */
export async function rebuild({ batch = 200 } = {}) {
  let after = 0;
  let fans = 0;
  for (;;) {
    const ids = await transaction(async (client) => {
      await unlimited(client);
      await lockBoards(client);
      const { rows } = await client.query(
        `SELECT id FROM users u WHERE id > $1
            AND (EXISTS (SELECT 1 FROM predictions WHERE user_id = u.id)
              OR EXISTS (SELECT 1 FROM board_totals WHERE user_id = u.id)
              OR EXISTS (SELECT 1 FROM board_days WHERE user_id = u.id))
          ORDER BY id LIMIT $2`, [after, batch]);
      const found = rows.map((r) => r.id);
      if (!found.length) return found;
      await client.query('DELETE FROM board_days WHERE user_id = ANY($1)', [found]);
      await client.query('DELETE FROM board_totals WHERE user_id = ANY($1)', [found]);
      const { rows: picks } = await client.query(
        `SELECT DISTINCT ${PICKED}, match_id AS "matchId", run FROM predictions
          WHERE user_id = ANY($1) AND status = 'scored'`, [found]);
      await refresh(client, picks);
      return found;
    });
    if (!ids.length) return fans;
    fans += ids.length;
    after = ids.at(-1);
  }
}

// What the totals should hold, added up straight from the picks, without the day rows.
const EXPECTED = `
  WITH picks AS (
    SELECT s.scope, p.user_id, p.points, ${DAY('p.scored_at')} AS day,
           row_number() OVER (PARTITION BY s.scope, p.user_id, ${DAY('p.scored_at')} ORDER BY p.scored_at, p.id) AS nth
      FROM predictions p CROSS JOIN LATERAL (VALUES (p.match_id), ('*')) s(scope)
     WHERE p.status = 'scored'
  ), expected (scope, period, user_id, points, exact, picks) AS (
    SELECT scope, 'all' AS period, user_id, ${SUMS} FROM picks WHERE nth <= ${DAILY_CAP} GROUP BY scope, user_id
    UNION ALL
    SELECT scope, ${WEEK('day')}, user_id, ${SUMS} FROM picks WHERE nth <= ${DAILY_CAP} GROUP BY scope, ${WEEK('day')}, user_id
    UNION ALL
    SELECT match_id, 'r:' || run, user_id, ${SUMS} FROM predictions WHERE status = 'scored' GROUP BY match_id, run, user_id
  )`;

/** Totals that differ from a fresh count, at most 100 of them. One statement, so one moment. */
export async function verify() {
  return transaction(async (client) => {
    await unlimited(client);
    const { rows } = await client.query(
      `${EXPECTED}
       SELECT scope, period, user_id AS "userId", ARRAY[t.points, t.exact, t.picks] AS stored,
              ARRAY[e.points, e.exact, e.picks]::int[] AS counted
         FROM expected e FULL JOIN board_totals t USING (scope, period, user_id)
        WHERE (e.points, e.exact, e.picks) IS DISTINCT FROM (t.points, t.exact, t.picks)
        ORDER BY scope, period, user_id LIMIT 100`);
    return rows;
  });
}

/** Adds up the picks scored before totals were kept. */
export async function fillIfStale() {
  if (!(await query(`SELECT 1 FROM settings WHERE key = 'boards_stale'`)).rowCount) return;
  await rebuild();
  await query(`DELETE FROM settings WHERE key = 'boards_stale'`);
}
