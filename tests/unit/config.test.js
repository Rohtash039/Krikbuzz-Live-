import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

// Loads the config in a fresh process, returning its providers and everything it printed.
function load(env) {
  const code = `const { config } = await import('./server/src/config.js');
    console.log('PROVIDERS', JSON.stringify(config.llmProviders.map((p) => p.baseUrl)));`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', code], {
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
  return { providers: JSON.parse(out.split('PROVIDERS ')[1]), out };
}

test('a key that is not a Groq key is never sent to Groq, and never printed', () => {
  const code = `const { config } = await import('./server/src/config.js'); console.log('n=' + config.llmProviders.length);`;
  const result = execFileSync(process.execPath, ['--input-type=module', '-e', code], {
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, GROQ_API_KEY: 'xai-secret-value-123' }, encoding: 'utf8',
  });
  assert.match(result, /n=0/);
  const { providers, out } = load({ GROQ_API_KEY: 'xai-secret-value-123' });
  assert.deepEqual(providers, []);
  assert.doesNotMatch(out, /secret-value/);
});

test('a Groq key is used, and any key works with another base URL', () => {
  assert.deepEqual(load({ GROQ_API_KEY: 'gsk_abc' }).providers, ['https://api.groq.com/openai/v1']);
  assert.deepEqual(load({ LLM_API_KEY: 'mock', LLM_BASE_URL: 'http://localhost:1' }).providers, ['http://localhost:1']);
});
