import crypto from 'node:crypto';
import { log } from './log.js';

const env = process.env;
const production = env.NODE_ENV === 'production';
// web: pages, API and sockets. worker: the simulator and background jobs. all: both.
const role = env.ROLE || 'all';
if (!['web', 'worker', 'all'].includes(role)) throw new Error('ROLE must be web, worker or all');
if (role !== 'all' && !env.REDIS_URL) {
  throw new Error(`ROLE=${role} needs REDIS_URL: without it, what one process does never reaches the other`);
}

if (production && !env.JWT_SECRET) throw new Error('JWT_SECRET is required in production');

function provider(name, baseUrl, apiKey, models) {
  if (!apiKey) return null;
  // Guard against a key for another service (xAI's "Grok" is easily taken for Groq): sending
  // it to Groq would hand a secret to the wrong company. The value is never logged.
  if (new URL(baseUrl).hostname === 'api.groq.com' && !apiKey.startsWith('gsk_')) {
    log.warn('LLM disabled: the key set for api.groq.com is not a Groq key (they start "gsk_"). It has not been sent.');
    return null;
  }
  return { name, baseUrl: baseUrl.replace(/\/$/, ''), apiKey, models };
}

export const config = {
  production,
  role,
  port: Number(env.PORT || 3000),
  databaseUrl: env.DATABASE_URL || 'postgres://krik:krik@localhost:5433/krik',
  db: {
    poolMax: Number(env.PG_POOL_MAX || 8), // web requests and workers; the ball writer has 2 of its own
    statementTimeoutMs: Number(env.PG_STATEMENT_TIMEOUT_MS ?? 5000),
    writeTimeoutMs: Number(env.PG_WRITE_TIMEOUT_MS ?? 10_000),
  },
  redisUrl: env.REDIS_URL || null,
  // Watching the app. All optional.
  metricsToken: env.METRICS_TOKEN || null, // /metrics is off without it
  alertWebhookUrl: env.ALERT_WEBHOOK_URL || null, // Discord or Slack; alerts are only logged without it
  alertAfterMs: Number(env.ALERT_AFTER_MS || 10_000), // no ball for this long is an alert
  alertGraceMs: Number(env.ALERT_GRACE_MS ?? 60_000), // time to start up before any alert
  sentryDsn: env.SENTRY_DSN || null,
  readCacheMs: Number(env.READ_CACHE_MS ?? 1000), // how long identical public reads are shared
  jwtSecret: env.JWT_SECRET || crypto.randomBytes(32).toString('hex'),
  accessTokenTtl: env.ACCESS_TOKEN_TTL || '2h',
  refreshDays: Number(env.REFRESH_TOKEN_DAYS || 30),
  adminEmail: env.ADMIN_EMAIL?.toLowerCase() || null,
  adminPassword: env.ADMIN_PASSWORD || null,
  google: env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
    ? {
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
        redirectUri: env.GOOGLE_REDIRECT_URI || null,
      }
    : null,
  tickMs: Math.min(Number(env.TICK_MS || 2000), 2900),
  simEnabled: env.SIM_ENABLED !== 'false',
  // The header your proxy sets with the caller's address, e.g. cf-connecting-ip on Render.
  clientIpHeader: env.CLIENT_IP_HEADER?.toLowerCase() || null,
  // Only for tests, which build the client elsewhere so a running app keeps its own copy.
  clientDist: env.CLIENT_DIST || null,
  commentaryWarmup: env.COMMENTARY_WARMUP !== 'false',
  llmProviders: /** @type {NonNullable<ReturnType<typeof provider>>[]} */ ([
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
  ].filter(Boolean)),
  // Account email. Without a provider, development logs the links and production sends none.
  appUrl: env.APP_URL || env.RENDER_EXTERNAL_URL || null,
  brevoApiKey: env.BREVO_API_KEY || null,
  brevoApiUrl: env.BREVO_API_URL || 'https://api.brevo.com',
  emailFrom: env.EMAIL_FROM || null,
  emailDailyCap: Number(env.EMAIL_DAILY_CAP ?? 300),
  emailResetReserve: Number(env.EMAIL_RESET_RESERVE ?? 50),
  // Hours that the demo's raw balls are kept. Results and scorecards are kept for good.
  demoBallHours: Number(env.DEMO_BALL_RETENTION_HOURS ?? 24),
  // Per minute, except wsOpen (sockets at once). See limits.js.
  limits: Object.fromEntries(Object.entries({
    loginPerUser: ['LIMIT_LOGIN_PER_USER', 10], // one email from one address
    loginPerIp: ['LIMIT_LOGIN_PER_IP', 300],
    signupPerIp: ['LIMIT_SIGNUP_PER_IP', 900],
    mailPerUser: ['LIMIT_MAIL_PER_USER', 3],
    mailPerIp: ['LIMIT_MAIL_PER_IP', 30],
    askPerIp: ['LIMIT_ASK_PER_IP', 120],
    pushPerIp: ['LIMIT_PUSH_PER_IP', 30],
    leagueJoinPerUser: ['LIMIT_LEAGUE_JOIN_PER_USER', 10],
    wsOpenPerIp: ['LIMIT_WS_OPEN_PER_IP', 1000],
    wsNewPerIp: ['LIMIT_WS_NEW_PER_IP', 3000],
  }).map(([name, [key, fallback]]) => [name, Number(env[key] ?? fallback)])),
  pushWorker: env.PUSH_WORKER !== 'false', // whether this instance sends queued notifications
  ws: {
    maxConnections: Number(env.WS_MAX_CONNECTIONS || 5000), // sockets on this instance
    shedBytes: Number(env.WS_SHED_BYTES || 256_000), // queued beyond this: skip chat and boards
    slowBytes: Number(env.WS_SLOW_BYTES || 1_000_000), // beyond this for slowMs: drop the client
    slowMs: Number(env.WS_SLOW_MS || 15_000),
    hardBytes: Number(env.WS_HARD_BYTES || 8_000_000), // beyond this: drop at once
    snapshotBehind: Number(env.WS_SNAPSHOT_BEHIND || 120), // entries missed before a snapshot
    chatBatchMs: Number(env.WS_CHAT_BATCH_MS || 250),
    drainMs: Number(env.WS_DRAIN_MS ?? 5000), // sockets are closed over this long on shutdown
  },
  // Password hashes computed at once; the rest wait, so sign-ups never starve the server.
  hashConcurrency: Number(env.HASH_CONCURRENCY || 2),
  hashQueue: Number(env.HASH_QUEUE ?? 500), // beyond this many waiting, answer "busy"
  // LLM calls allowed per UTC day, counted in the database.
  caps: {
    template: Number(env.LLM_TEMPLATE_DAILY_CAP ?? 40), // writing and proofreading
    wicket: Number(env.LLM_WICKET_DAILY_CAP ?? 30),
    summary: Number(env.LLM_SUMMARY_DAILY_CAP ?? 20),
    ask: Number(env.LLM_ASK_DAILY_CAP ?? 1000), // understanding unfamiliar questions
    moderation: Number(env.LLM_MODERATION_DAILY_CAP ?? 1000), // chat checks and rechecks
  },
  vapid: env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY
    ? { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY }
    : null,
  vapidSubject: env.VAPID_SUBJECT || 'mailto:admin@example.com',
};
