// Fills the LLM commentary cache for every scripted ball. Resumable: rerun until none are left.
import { pool } from '../server/src/db/pool.js';
import { migrate } from '../server/src/db/migrate.js';
import { loadCache, warmUp } from '../server/src/ai/commentary.js';
import { llmEnabled } from '../server/src/ai/llm.js';

if (!llmEnabled()) {
  console.error('Set GROQ_API_KEY (or LLM_API_KEY) first.');
  process.exit(1);
}
await migrate();
await loadCache();
await warmUp();
await pool.end();
