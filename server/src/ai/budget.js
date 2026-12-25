// Daily LLM budgets, counted in the database so restarts and other instances share them.
import { query } from '../db/pool.js';

const TODAY = `(now() AT TIME ZONE 'utc')::date`;

const bump = (task, column) => query(
  `INSERT INTO llm_usage (day, task, ${column}) VALUES (${TODAY}, $1, 1)
   ON CONFLICT (day, task) DO UPDATE SET ${column} = llm_usage.${column} + 1`, [task]);

/** A meter for one task. `cap` of null counts without limiting. */
/**
 * @param {string} task
 * @param {number | null} [cap]
 */
export function meter(task, cap = null) {
  return {
    /** Takes one call from today's budget; false when it is spent. */
    async reserve() {
      await query(`INSERT INTO llm_usage (day, task) VALUES (${TODAY}, $1) ON CONFLICT DO NOTHING`, [task]);
      const { rowCount } = await query(
        `UPDATE llm_usage SET calls = calls + 1
          WHERE day = ${TODAY} AND task = $1 AND ($2::int IS NULL OR calls < $2)`, [task, cap]);
      return rowCount === 1;
    },
    fail: () => bump(task, 'failures'),
    reject: () => bump(task, 'rejected'),
  };
}

export async function usageToday() {
  const { rows } = await query(`SELECT task, calls, failures, rejected FROM llm_usage WHERE day = ${TODAY}`);
  return Object.fromEntries(rows.map(({ task, ...counts }) => [task, counts]));
}
