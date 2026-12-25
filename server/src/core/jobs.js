// Postgres-backed queue. SKIP LOCKED lets several workers claim without waiting on each other.
import { query } from '../db/pool.js';

/** Pass a transaction client as `db` to enqueue together with other writes. */
export const enqueue = (kind, payload, { db = { query }, delayMs = 0 } = {}) => db.query(
  'INSERT INTO jobs (kind, payload, run_at) VALUES ($1, $2, now() + make_interval(secs => $3))',
  [kind, JSON.stringify(payload), delayMs / 1000]);

export async function claim(kind, limit) {
  const { rows } = await query(
    `UPDATE jobs SET status = 'running', attempts = attempts + 1, locked_at = now()
      WHERE id IN (
        SELECT id FROM jobs
         WHERE kind = $1 AND run_at <= now()
           AND (status = 'queued' OR (status = 'running' AND locked_at < now() - interval '2 minutes'))
         ORDER BY id FOR UPDATE SKIP LOCKED LIMIT $2)
      RETURNING id, payload, attempts`,
    [kind, limit],
  );
  return rows.sort((a, b) => Number(a.id) - Number(b.id));
}

export const complete = (ids) => query('DELETE FROM jobs WHERE id = ANY($1)', [ids]);

/** Back off (base, then 4x each time) until the attempts run out. */
export const retry = (ids, error, { maxAttempts = 5, baseMs = 30_000 } = {}) => query(
  `UPDATE jobs SET status = CASE WHEN attempts >= $2 THEN 'failed' ELSE 'queued' END,
          run_at = now() + make_interval(secs => $3 * power(4, attempts - 1) / 1000.0),
          last_error = $4, locked_at = NULL
    WHERE id = ANY($1)`,
  [ids, maxAttempts, baseMs, String(error).slice(0, 300)],
);
