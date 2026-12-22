import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, dropDb, sql } from '../helpers/db.js';

const url = await freshDb('queue');
process.env.DATABASE_URL = url;
const { migrate } = await import('../../server/src/db/migrate.js');
const { pool } = await import('../../server/src/db/pool.js');
const jobs = await import('../../server/src/core/jobs.js');
const { meter, usageToday } = await import('../../server/src/ai/budget.js');
await migrate();

after(async () => {
  await pool.end();
  await dropDb('queue');
});

test('two workers never claim the same job', async () => {
  for (let i = 0; i < 20; i++) await jobs.enqueue('demo', { i });
  const [a, b] = await Promise.all([jobs.claim('demo', 20), jobs.claim('demo', 20)]);
  const ids = [...a, ...b].map((j) => j.id);
  assert.equal(ids.length, 20);
  assert.equal(new Set(ids).size, 20);
  await jobs.complete(ids);
  assert.equal((await sql(url, `SELECT count(*)::int AS n FROM jobs`))[0].n, 0);
});

test('a failed job waits, then is retried, then is parked as failed', async () => {
  await jobs.enqueue('flaky', {});
  for (let attempt = 1; attempt <= 3; attempt++) {
    const [job] = await jobs.claim('flaky', 1);
    assert.equal(job.attempts, attempt);
    await jobs.retry([job.id], 'boom', { maxAttempts: 3, baseMs: 60_000 });
    assert.deepEqual(await jobs.claim('flaky', 1), [], 'not due yet');
    await sql(url, `UPDATE jobs SET run_at = now() WHERE kind = 'flaky'`);
  }
  assert.deepEqual(await jobs.claim('flaky', 1), []);
  assert.deepEqual(await sql(url, `SELECT status, last_error FROM jobs WHERE kind = 'flaky'`), [{ status: 'failed', last_error: 'boom' }]);
});

test('a job abandoned by a crashed worker is picked up again', async () => {
  await jobs.enqueue('orphan', {});
  await jobs.claim('orphan', 1);
  await sql(url, `UPDATE jobs SET locked_at = now() - interval '5 minutes' WHERE kind = 'orphan'`);
  assert.equal((await jobs.claim('orphan', 1)).length, 1);
});

test('a daily cap holds even when many calls arrive at once, and is stored', async () => {
  const wicket = meter('wicket', 5);
  const granted = await Promise.all(Array.from({ length: 30 }, () => wicket.reserve()));
  assert.equal(granted.filter(Boolean).length, 5);
  await wicket.fail();
  assert.deepEqual((await usageToday()).wicket, { calls: 5, failures: 1, rejected: 0 });
  assert.equal(await meter('wicket', 5).reserve(), false, 'a restart does not reset it');
});
