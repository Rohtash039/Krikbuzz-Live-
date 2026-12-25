// Generates any missing commentary templates and reports how the model did. Resumable.
// RAW_REPLIES=<file> keeps every reply, so rule changes can be re-scored without new calls.
import fs from 'node:fs';
import { config } from '../server/src/config.js';
import { closePools, pool, query } from '../server/src/db/pool.js';
import { migrate } from '../server/src/db/migrate.js';
import { loadTemplates, generateTemplates } from '../server/src/ai/commentary.js';
import { llmEnabled } from '../server/src/ai/llm.js';

if (!llmEnabled()) {
  console.error('Set GROQ_API_KEY (or LLM_API_KEY) first.');
  process.exit(1);
}
const target = new URL(config.databaseUrl);
console.log(`Writing templates to ${target.host}${target.pathname}`);
await migrate();
await loadTemplates();
const stats = await generateTemplates({
  pauseMs: Number(process.env.PAUSE_MS ?? 20000), // 8,000 tokens a minute on the free plan
  // OUTCOMES=dot,run:1 tries a few before spending quota on all of them.
  ...(process.env.OUTCOMES && { outcomes: process.env.OUTCOMES.split(',') }),
  onReply: (key, reply) => process.env.RAW_REPLIES
    && fs.appendFileSync(process.env.RAW_REPLIES, `${JSON.stringify({ key, reply })}\n`),
});

const judged = stats.added + stats.rejected.length;
console.log(`\nrequests answered: ${stats.calls}; ${stats.stopped}`);
console.log(`accepted ${stats.added}, rejected ${stats.rejected.length}, duplicates ${stats.duplicates}`);
if (judged) console.log(`pass rate: ${((stats.added / judged) * 100).toFixed(1)}% of new lines`);

// Reasons, with the particular word removed so like counts with like, then the words themselves.
const tally = (items) => [...items.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map())].sort((a, b) => b[1] - a[1]);
console.log('\ntop rejection reasons:');
for (const [reason, n] of tally(stats.rejected.map((r) => r.problem.split(':')[0])).slice(0, 6)) console.log(`  ${n}  ${reason}`);
console.log('most rejected words:', tally(stats.rejected.flatMap((r) => r.problem.match(/(?<=word not allowed: ).*/) ?? []))
  .slice(0, 25).map(([w, n]) => `${w} (${n})`).join(', '));

const { rows } = await query('SELECT outcome, text FROM commentary_templates ORDER BY random() LIMIT 20');
console.log('\n20 accepted templates, picked at random:');
for (const { outcome, text } of rows) console.log(`  ${outcome.padEnd(16)} ${text}`);
await closePools();
