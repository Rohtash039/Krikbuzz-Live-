// Runs the fan questions and lists wrong answers and avoidable refusals. Unfamiliar wording
// goes to the model only when an LLM key is set.
//   node --env-file=.env tests/eval/ask.js     (with DATABASE_URL pointing at a test database)
import { evalMatch } from './match.js';
import { FAN_QUESTIONS } from './fan-questions.js';
import { FRESH_QUESTIONS } from './fan-fresh.js';

// SET=fresh runs the 20 that were never tuned against.
const QUESTIONS = process.env.SET === 'fresh' ? FRESH_QUESTIONS : FAN_QUESTIONS;
import { ask } from '../../server/src/ai/ask/index.js';
import { parse } from '../../server/src/ai/ask/parse.js';
import { llmEnabled } from '../../server/src/ai/llm.js';
import { pool } from '../../server/src/db/pool.js';
import { config } from '../../server/src/config.js';

const useModel = llmEnabled();
if (useModel && !/_test$/.test(new URL(config.databaseUrl).pathname)) {
  console.error('Point DATABASE_URL at a _test database: model calls are counted there.');
  process.exit(1);
}
const match = evalMatch();
const wrong = [];
const refused = [];
let right = 0;
let sent = 0;

for (const [question, expected] of QUESTIONS) {
  const unfamiliar = parse(question).unknown?.length > 0;
  if (useModel && unfamiliar) {
    sent++;
    await new Promise((resolve) => setTimeout(resolve, 7000)); // stay under the per-minute limit
  }
  const { answer, answered, intent } = await ask(question, match);
  if (!expected) {
    if (answered) wrong.push(`${question}  [should refuse; ${intent}] ${answer}`);
    else right++;
  } else if (!answered) refused.push(`${question}${unfamiliar ? '  (unfamiliar words)' : ''}`);
  else if (expected.every((re) => re.test(answer))) right++;
  else wrong.push(`${question}  [${intent}] ${answer}`);
}

console.log(`model ${useModel ? `used for ${sent} questions` : 'not available'}`);
console.log(`right: ${right} of ${QUESTIONS.length}`);
console.log(`wrong answers (${wrong.length}):`);
wrong.forEach((line) => console.log(`  ${line}`));
console.log(`answerable but refused (${refused.length}):`);
refused.forEach((line) => console.log(`  ${line}`));
await pool.end();
