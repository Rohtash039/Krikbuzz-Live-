// Generates any missing commentary templates. Resumable: rerun on another day to finish.
import { pool } from '../server/src/db/pool.js';
import { migrate } from '../server/src/db/migrate.js';
import { loadTemplates, generateTemplates } from '../server/src/ai/commentary.js';
import { llmEnabled } from '../server/src/ai/llm.js';

if (!llmEnabled()) {
  console.error('Set GROQ_API_KEY (or LLM_API_KEY) first.');
  process.exit(1);
}
await migrate();
await loadTemplates();
await generateTemplates({ pauseMs: 8000 });
await pool.end();
