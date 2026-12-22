import crypto from 'node:crypto';

const env = process.env;
const production = env.NODE_ENV === 'production';

if (production && !env.JWT_SECRET) throw new Error('JWT_SECRET is required in production');

const provider = (name, baseUrl, apiKey, models) =>
  apiKey ? { name, baseUrl: baseUrl.replace(/\/$/, ''), apiKey, models } : null;

export const config = {
  port: Number(env.PORT || 3000),
  databaseUrl: env.DATABASE_URL || 'postgres://krik:krik@localhost:5433/krik',
  redisUrl: env.REDIS_URL || null,
  jwtSecret: env.JWT_SECRET || crypto.randomBytes(32).toString('hex'),
  adminEmail: env.ADMIN_EMAIL?.toLowerCase() || null,
  adminPassword: env.ADMIN_PASSWORD || null,
  tickMs: Math.min(Number(env.TICK_MS || 2000), 2900),
  simEnabled: env.SIM_ENABLED !== 'false',
  // Only for tests, which build the client elsewhere so a running app keeps its own copy.
  clientDist: env.CLIENT_DIST || null,
  commentaryWarmup: env.COMMENTARY_WARMUP !== 'false',
  llmProviders: [
    provider('primary', env.LLM_BASE_URL || 'https://api.groq.com/openai/v1', env.GROQ_API_KEY || env.LLM_API_KEY, {
      commentary: env.LLM_MODEL_COMMENTARY || 'openai/gpt-oss-120b',
      ask: env.LLM_MODEL_ASK || 'qwen/qwen3.8-27b',
      moderation: env.LLM_MODEL_MODERATION || 'openai/gpt-oss-20b',
    }),
    provider('fallback', env.LLM_FALLBACK_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta/openai', env.LLM_FALLBACK_API_KEY, {
      commentary: env.LLM_FALLBACK_MODEL,
      ask: env.LLM_FALLBACK_MODEL,
      moderation: env.LLM_FALLBACK_MODEL,
    }),
  ].filter(Boolean),
  // LLM calls allowed per UTC day, counted in the database.
  caps: {
    template: Number(env.LLM_TEMPLATE_DAILY_CAP ?? 40),
    wicket: Number(env.LLM_WICKET_DAILY_CAP ?? 30),
    summary: Number(env.LLM_SUMMARY_DAILY_CAP ?? 20),
  },
  vapid: env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY
    ? { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY }
    : null,
  vapidSubject: env.VAPID_SUBJECT || 'mailto:admin@example.com',
};
