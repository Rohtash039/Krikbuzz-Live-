// Postgres-backed queue. SKIP LOCKED lets several workers claim without waiting on each other.
// A job belongs to its latest claim: the attempt number is checked when it is finished, so a
// worker that was too slow cannot finish a job another has since taken over.
// status: queued, running, or failed (given up on, and kept for an admin to retry or discard).
import { query } from '../db/pool.js';

export const MAX_ATTEMPTS = 5;
const ABANDONED = `locked_at < now() - interval '2 minutes'`;

/** Pass a transaction client as `db` to enqueue together with other writes. */
export const enqueue = (kind, payload, { db = { query }, delayMs = 0 } = {}) => db.query(
  'INSERT INTO jobs (kind, payload, run_at) VALUES ($1, $2, now() + make_interval(secs => $3))',
  [kind, JSON.stringify(payload), delayMs / 1000]);

export async function claim(kind, limit, { maxAttempts = MAX_ATTEMPTS } = {}) {
  // Out of attempts and never heard from again: running it takes the worker down. Park it.
  await query(
    `UPDATE jobs SET status = 'failed', locked_at = NULL,
            last_error = COALESCE(last_error, 'the worker stopped while running it')
      WHERE kind = $1 AND status = 'running' AND ${ABANDONED} AND attempts >= $2`, [kind, maxAttempts]);
  const { rows } = await query(
    `UPDATE jobs SET status = 'running', attempts = attempts + 1, locked_at = now()
      WHERE id IN (
        SELECT id FROM jobs
         WHERE kind = $1 AND run_at <= now() AND (status = 'queued' OR (status = 'running' AND ${ABANDONED}))
         ORDER BY id FOR UPDATE SKIP LOCKED LIMIT $2)
      RETURNING id, payload, attempts, created_at AS "createdAt"`,
    [kind, limit],
  );
  return rows.sort((a, b) => Number(a.id) - Number(b.id));
}

// Only the claim that still holds a job may change it.
const HELD = `status = 'running' AND (id, attempts) IN (SELECT * FROM unnest($1::bigint[], $2::int[]))`;
const holding = (jobs) => [jobs.map((job) => job.id), jobs.map((job) => job.attempts)];

export const complete = (jobs, db = { query }) => db.query(`DELETE FROM jobs WHERE ${HELD}`, holding(jobs));

/** Back off (base, then 4x each time) until the attempts run out. */
export const retry = (jobs, error, { maxAttempts = MAX_ATTEMPTS, baseMs = 30_000 } = {}) => query(
  `UPDATE jobs SET status = CASE WHEN attempts >= $3 THEN 'failed' ELSE 'queued' END,
          run_at = now() + make_interval(secs => $4 * power(4, attempts - 1) / 1000.0),
          last_error = $5, locked_at = NULL
    WHERE ${HELD}`,
  [...holding(jobs), maxAttempts, baseMs, String(error).slice(0, 300)],
);

/** Puts jobs back without counting the try: nothing was wrong with them. */
export const postpone = (jobs, delayMs) => query(
  `UPDATE jobs SET status = 'queued', attempts = attempts - 1, locked_at = NULL,
          run_at = now() + make_interval(secs => $3)
    WHERE ${HELD}`,
  [...holding(jobs), delayMs / 1000],
);
