import test from 'node:test';
import assert from 'node:assert/strict';

Object.assign(process.env, { LLM_API_KEY: 'x', LLM_BASE_URL: 'http://127.0.0.1:9' });
const { complete } = await import('../../server/src/ai/llm.js');

test('a budget that cannot be read gives no answer rather than an error', async () => {
  const causes = [];
  const meter = { reserve: async () => { throw new Error('database is away'); } };
  assert.equal(await complete('ask', { system: 's', user: 'u', meter, trace: (t) => causes.push(t.cause) }), null);
  assert.deepEqual(causes, ['error']);
});
