// Where the commentary on stored balls came from, how full the template pools are, and
// today's LLM usage. Read-only.
import { closePools, pool, query } from '../server/src/db/pool.js';
import { OUTCOMES, targetFor } from '../server/src/ai/outcomes.js';
import { usageToday } from '../server/src/ai/budget.js';

// Balls bowled before this change are labelled 'ai' or 'template'.
const { rows } = await query(
  `SELECT CASE data->>'commentarySource' WHEN 'ai' THEN 'ai_live (old)' WHEN 'template' THEN 'builtin (old)'
            ELSE data->>'commentarySource' END AS source, count(*)::int AS balls
     FROM balls GROUP BY 1 ORDER BY 2 DESC`);
const total = rows.reduce((n, r) => n + r.balls, 0);
console.log(`Commentary on ${total} stored balls:`);
for (const { source, balls } of rows) console.log(`  ${source.padEnd(14)} ${balls}  (${((balls / total) * 100).toFixed(1)}%)`);

const pools = Object.fromEntries((await query('SELECT outcome, count(*)::int AS n FROM commentary_templates GROUP BY 1'))
  .rows.map((r) => [r.outcome, r.n]));
console.log('\nLLM templates per outcome:');
for (const key of OUTCOMES) console.log(`  ${key.padEnd(16)} ${pools[key] ?? 0}/${targetFor(key)}`);

console.log('\nLLM calls today (UTC):', await usageToday());
await closePools();
