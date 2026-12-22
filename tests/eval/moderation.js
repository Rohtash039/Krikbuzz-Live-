// Measures moderation on the 60 fresh messages with the real model, the way production works:
// local rules, then one model call with an 800ms budget, then a batched recheck of the late ones.
//   node --env-file=.env tests/eval/moderation.js      (DATABASE_URL must be a _test database)
import fs from 'node:fs';
import { config } from '../../server/src/config.js';
import { pool, query } from '../../server/src/db/pool.js';
import { migrate } from '../../server/src/db/migrate.js';
import { enqueue } from '../../server/src/core/jobs.js';
import { blocklisted, judge, recheck } from '../../server/src/ai/moderation.js';
import { llmEnabled } from '../../server/src/ai/llm.js';
import { MESSAGES } from './moderation-messages.js';

if (!llmEnabled() || !/_test$/.test(new URL(config.databaseUrl).pathname)) {
  console.error('Needs an LLM key and a DATABASE_URL ending in _test.');
  process.exit(1);
}
await migrate();
const PACE_MS = Number(process.env.PACE_MS ?? 7000); // one call per message, under 10 a minute
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const results = [];
for (const [text, abusive] of MESSAGES) {
  const r = { text, abusive: Boolean(abusive), local: blocklisted(text), verdict: null, ms: null, cause: null };
  if (!r.local) {
    await sleep(PACE_MS);
    const started = Date.now();
    // A long limit, to see the real delay; anything over 800ms counts as a timeout below.
    r.verdict = await judge(text, { timeoutMs: 10_000, trace: (t) => { r.cause = t.cause; } });
    r.ms = Date.now() - started;
  }
  results.push(r);
}

// Production would have posted these unchecked and queued them. Put them through the real recheck.
const late = results.filter((r) => !r.local && (r.ms > 800 || r.verdict === null));
const { rows: [user] } = await query(
  `INSERT INTO users (email, name, password_hash) VALUES ($1, 'eval', 'none:none') RETURNING id`,
  [`eval-${Date.now()}@test.local`]);
for (const r of late) {
  const { rows: [row] } = await query(
    `INSERT INTO chat (match_id, user_id, name, text) VALUES ('demo', $1, 'eval', $2) RETURNING id`, [user.id, r.text]);
  r.chatId = row.id;
  await enqueue('moderate', { id: row.id });
}
const removed = new Set();
for (let round = 0; round < 6; round++) {
  await sleep(PACE_MS);
  await recheck({ onRemove: (_, id) => removed.add(id) });
  const { rows: [left] } = await query(`SELECT count(*)::int AS n FROM jobs WHERE kind = 'moderate' AND status = 'queued'`);
  if (!left.n) break;
  await query(`UPDATE jobs SET run_at = now() WHERE kind = 'moderate' AND status = 'queued'`);
}

const at = (r, limit) => r.local || (r.verdict === true && r.ms <= limit);
const stages = [
  ['local rules alone', (r) => r.local],
  ['refused on send (800ms)', (r) => at(r, 800)],
  ['after the batch recheck', (r) => at(r, 800) || removed.has(r.chatId)],
  ['(if the limit were 1500ms)', (r) => at(r, 1500)],
];
const abusive = results.filter((r) => r.abusive);
const harmless = results.filter((r) => !r.abusive);
console.log('stage                        abusive caught   harmless blocked');
for (const [name, caught] of stages) {
  console.log(`${name.padEnd(28)} ${String(abusive.filter(caught).length).padStart(3)}/${abusive.length}`
    + `           ${String(harmless.filter(caught).length).padStart(3)}/${harmless.length}`);
}
const times = results.filter((r) => r.ms != null && r.verdict !== null).map((r) => r.ms).sort((a, b) => a - b);
const pct = (p) => times[Math.min(times.length - 1, Math.floor(times.length * p))];
console.log(`\nmodel replies: ${times.length}; delay p50 ${pct(0.5)}ms, p95 ${pct(0.95)}ms, max ${times.at(-1)}ms`);
const silent = results.filter((r) => !r.local && r.verdict === null).map((r) => r.cause);
console.log(`over the 800ms limit: ${times.filter((t) => t > 800).length}; no verdict at all: ${silent.join(', ') || 'none'}`);
console.log(`\nmissed after everything:`);
for (const r of abusive.filter((x) => !stages[2][1](x))) console.log(`  ${r.text}`);
console.log('harmless messages blocked:');
for (const r of harmless.filter(stages[2][1])) console.log(`  ${r.local ? 'by rules' : 'by model'}: ${r.text}`);
if (process.env.RAW) fs.writeFileSync(process.env.RAW, JSON.stringify(results, null, 1));
await pool.end();
