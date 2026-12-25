// Minimal client for OpenAI-compatible APIs (Groq, Gemini, OpenRouter) with quota guards.
// It never throws: every caller has a non-LLM fallback, so failure is just `null`.
import { config } from '../config.js';
import { breaker } from './breaker.js';
import { log, safeError } from '../log.js';
import { llmCalls } from '../metrics.js';

const RPM = Number(process.env.LLM_RPM || 10);
const limits = new Map(); // provider:model -> { calls: number[], blockedUntil, plain }

const limitFor = (key) => {
  if (!limits.has(key)) limits.set(key, { calls: [], blockedUntil: 0, plain: false });
  return limits.get(key);
};

// Kept apart by patience: a model too slow for the 800ms chat check may still be fine for a batch.
const circuits = new Map(); // provider:model:quick|slow -> breaker
const circuitFor = (key) => {
  if (!circuits.has(key)) circuits.set(key, breaker());
  return circuits.get(key);
};

/** For the admin: what this instance is currently holding back from. */
export const circuitStates = () => [...circuits].map(([key, circuit]) => ({ key, state: circuit.state() }));

export const llmEnabled = () => config.llmProviders.length > 0;

/** Why a call gave nothing, when the reason is ours or the provider's and not the request's. */
export const unavailable = (cause) => ['budget', 'local-limit', 'rate-limited', '429', 'breaker'].includes(cause);

/** Says once per model what the account is really allowed, from the provider's own headers. */
function reportLimits(limit, label, headers) {
  const [perDay, perMinute] = ['requests', 'tokens'].map((k) => headers.get(`x-ratelimit-limit-${k}`));
  if (limit.reported || !perDay) return;
  limit.reported = true;
  log.info('llm limits', { model: label, perDay, tokensPerMinute: perMinute });
}

function extraParams(model) {
  if (model.includes('gpt-oss')) return { reasoning_effort: 'low' };
  if (model.includes('qwen')) return { reasoning_effort: 'none' };
  return {};
}

/** `meter` (see budget.js) is charged for every HTTP attempt, retries and fallbacks included. */
/**
 * @param {'commentary' | 'ask' | 'moderation'} task
 * @param {{ system: string, user: string, maxTokens?: number, timeoutMs?: number,
 *   meter?: { reserve: () => Promise<boolean>, fail: () => Promise<any> }, trace?: (t: any) => void }} options
 */
export async function complete(task, { system, user, maxTokens = 400, timeoutMs = 8000, meter, trace: tell = () => {} }) {
  const trace = (/** @type {any} */ event) => {
    llmCalls.inc({ task, outcome: event.cause });
    tell(event);
  };
  const deadline = Date.now() + timeoutMs;
  for (const provider of config.llmProviders) {
    const model = provider.models[task];
    if (!model) continue;
    const limit = limitFor(`${provider.name}:${model}`);
    const now = Date.now();
    limit.calls = limit.calls.filter((t) => now - t < 60_000);
    if (now < limit.blockedUntil) { trace({ model, cause: 'rate-limited' }); continue; }
    if (limit.calls.length >= RPM) { trace({ model, cause: 'local-limit' }); continue; }
    const circuit = circuitFor(`${provider.name}:${model}:${timeoutMs < 2000 ? 'quick' : 'slow'}`);

    // One retry without optional parameters, for models that reject them.
    for (let attempt = 0; attempt < 2; attempt++) {
      const remaining = deadline - Date.now();
      if (remaining <= 50) return null;
      if (!circuit.allow()) { // it keeps failing: give it a rest
        trace({ model, cause: 'breaker' });
        break;
      }
      // If the budget cannot be read, no call is made, and the breaker is not left waiting for one.
      const allowed = meter ? await meter.reserve().catch((err) => {
        log.warn('llm budget unreadable', safeError(err));
        return null;
      }) : true;
      if (!allowed) { // today's budget is spent, or unreadable
        circuit.release();
        trace({ model, cause: allowed === null ? 'error' : 'budget' });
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
          circuit.release();
          limit.plain = true;
          continue;
        }
        if (res.ok) circuit.ok();
        else if (res.status === 429) circuit.release(); // handled by waiting as long as it asks
        else circuit.fail();
        if (!res.ok) {
          report(res.status === 429 ? '429' : 'http', { status: res.status });
          await meter?.fail();
        }
        if (res.status === 429) {
          const wait = Number(res.headers.get('retry-after')) || 60;
          limit.blockedUntil = Date.now() + wait * 1000;
          log.warn('llm rate limited', { model: `${provider.name}/${model}`, seconds: wait });
          break;
        }
        if (!res.ok) {
          log.warn('llm refused', { model: `${provider.name}/${model}`, status: res.status });
          limit.blockedUntil = Date.now() + 30_000;
          break;
        }
        const data = await res.json();
        const text = data.choices?.[0]?.message?.content?.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
        report(text ? 'ok' : 'empty', { finishReason: data.choices?.[0]?.finish_reason });
        if (text) return text;
        break;
      } catch (err) {
        circuit.fail();
        report(err.name === 'TimeoutError' ? 'timeout' : 'error');
        await meter?.fail().catch(() => {});
        log.warn('llm failed', { model: `${provider.name}/${model}`, error: err.name });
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
