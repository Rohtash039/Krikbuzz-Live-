// Minimal client for OpenAI-compatible APIs (Groq, Gemini, OpenRouter) with quota guards.
// It never throws: every caller has a non-LLM fallback, so failure is just `null`.
import { config } from '../config.js';

const RPM = Number(process.env.LLM_RPM || 10);
const limits = new Map(); // provider:model -> { calls: number[], blockedUntil, plain }

const limitFor = (key) => {
  if (!limits.has(key)) limits.set(key, { calls: [], blockedUntil: 0, plain: false });
  return limits.get(key);
};

export const llmEnabled = () => config.llmProviders.length > 0;

/** Says once per model what the account is really allowed, from the provider's own headers. */
function reportLimits(limit, label, headers) {
  const [perDay, perMinute] = ['requests', 'tokens'].map((k) => headers.get(`x-ratelimit-limit-${k}`));
  if (limit.reported || !perDay) return;
  limit.reported = true;
  console.log(`llm: ${label} allows ${perDay} requests/day and ${perMinute} tokens/minute`);
}

function extraParams(model) {
  if (model.includes('gpt-oss')) return { reasoning_effort: 'low' };
  if (model.includes('qwen')) return { reasoning_effort: 'none' };
  return {};
}

/** `meter` (see budget.js) is charged for every HTTP attempt, retries and fallbacks included. */
export async function complete(task, { system, user, maxTokens = 400, timeoutMs = 8000, meter, trace = () => {} }) {
  const deadline = Date.now() + timeoutMs;
  for (const provider of config.llmProviders) {
    const model = provider.models[task];
    if (!model) continue;
    const limit = limitFor(`${provider.name}:${model}`);
    const now = Date.now();
    limit.calls = limit.calls.filter((t) => now - t < 60_000);
    if (now < limit.blockedUntil) { trace({ model, cause: 'rate-limited' }); continue; }
    if (limit.calls.length >= RPM) { trace({ model, cause: 'local-limit' }); continue; }

    // One retry without optional parameters, for models that reject them.
    for (let attempt = 0; attempt < 2; attempt++) {
      const remaining = deadline - Date.now();
      if (remaining <= 50) return null;
      if (meter && !(await meter.reserve())) { // today's budget is spent
        trace({ model, cause: 'budget' });
        return null;
      }
      limit.calls.push(Date.now());
      const started = Date.now();
      const report = (cause, more) => trace({ model, cause, ms: Date.now() - started, ...more });
      try {
        const res = await fetch(`${provider.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: { authorization: `Bearer ${provider.apiKey}`, 'content-type': 'application/json' },
          signal: AbortSignal.timeout(remaining),
          body: JSON.stringify({
            model,
            temperature: 0.4,
            max_tokens: maxTokens,
            ...(limit.plain ? {} : extraParams(model)),
            messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
          }),
        });
        reportLimits(limit, `${provider.name}/${model}`, res.headers);
        if (res.status === 400 && !limit.plain) {
          limit.plain = true;
          continue;
        }
        if (!res.ok) {
          report(res.status === 429 ? '429' : 'http', { status: res.status });
          await meter?.fail();
        }
        if (res.status === 429) {
          const wait = Number(res.headers.get('retry-after')) || 60;
          limit.blockedUntil = Date.now() + wait * 1000;
          console.warn(`llm: ${provider.name}/${model} rate limited for ${wait}s`);
          break;
        }
        if (!res.ok) {
          console.warn(`llm: ${provider.name}/${model} returned ${res.status}`);
          limit.blockedUntil = Date.now() + 30_000;
          break;
        }
        const data = await res.json();
        const text = data.choices?.[0]?.message?.content?.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
        report(text ? 'ok' : 'empty', { finishReason: data.choices?.[0]?.finish_reason });
        if (text) return text;
        break;
      } catch (err) {
        report(err.name === 'TimeoutError' ? 'timeout' : 'error');
        await meter?.fail().catch(() => {});
        console.warn(`llm: ${provider.name}/${model} ${err.name}`);
        break;
      }
    }
  }
  return null;
}

/** Extracts the first JSON value from a reply that may be wrapped in prose or code fences. */
export function parseJson(text) {
  const match = text?.match(/[[{][\s\S]*[\]}]/);
  if (!match) return null;
  try {
    return JSON.parse(match[0]);
  } catch {
    return null;
  }
}
