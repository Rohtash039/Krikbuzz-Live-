// Makes one tiny request per configured model and prints the limits your account reports,
// which the public docs do not state for free plans. Costs one request per model.
import { config } from '../server/src/config.js';

if (!config.llmProviders.length) {
  console.error('Set GROQ_API_KEY (or LLM_API_KEY) first.');
  process.exit(1);
}

for (const { name, baseUrl, apiKey, models } of config.llmProviders) {
  const headers = { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' };
  const listed = await fetch(`${baseUrl}/models`, { headers }).then((r) => r.json()).catch(() => null);
  const available = new Set(listed?.data?.map((m) => m.id.replace(/^models\//, '')));
  for (const model of new Set(Object.values(models).filter(Boolean))) {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST', headers,
      body: JSON.stringify({ model, max_tokens: 5, messages: [{ role: 'user', content: 'Say ok' }] }),
    });
    const header = (key) => res.headers.get(`x-ratelimit-${key}`) ?? '?';
    console.log(`${name} ${model}${available.size && !available.has(model) ? ' (not in /models!)' : ''}: HTTP ${res.status}, `
      + `${header('limit-requests')} requests/day (${header('remaining-requests')} left), ${header('limit-tokens')} tokens/minute`);
  }
}
