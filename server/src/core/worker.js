// Runs one kind of job. A handler returns to say done, returns { later: ms } when now is a bad
// time (a spent budget, a provider that is down), or throws to be retried and, in the end, parked.
import { claim, complete, postpone, retry } from './jobs.js';

/**
 * One round. The handler gets the claimed batch, or with `each`, one job at a time so that a
 * failure is that job's alone. Returns how many jobs were claimed.
 */
/**
 * @param {string} kind
 * @param {Function} handle
 * @param {{ batch?: number, each?: boolean, maxAttempts?: number, baseMs?: number }} [options]
 */
export async function workOnce(kind, handle, { batch = 10, each = false, maxAttempts, baseMs } = {}) {
  const jobs = await claim(kind, batch, { maxAttempts });
  for (const group of each ? jobs.map((job) => [job]) : jobs.length ? [jobs] : []) {
    try {
      const result = await handle(each ? group[0] : group);
      if (result?.later) await postpone(group, result.later);
      else await complete(group);
    } catch (err) {
      console.error(`${kind} job:`, err.message);
      await retry(group, err.message, { maxAttempts, baseMs });
    }
  }
  return jobs.length;
}

/** Calls `round` every so often, never twice at once. Returns stop(), which waits for it. */
export function repeat(label, round, every) {
  /** @type {Promise<any> | null} */
  let running = null;
  const timer = setInterval(() => {
    running ??= Promise.resolve()
      .then(round)
      .catch((err) => console.error(`${label}:`, err.message))
      .finally(() => { running = null; });
  }, every);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await running;
  };
}
