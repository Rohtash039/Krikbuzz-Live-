// What watches the app: a request id and a log line for every request, /api/ready and /metrics.
import crypto from 'node:crypto';
import { context, log } from './log.js';
import { httpSeconds, registry, gauge } from './metrics.js';
import { listMatches } from './core/store.js';
import { viewers } from './realtime/hub.js';
import { query } from './db/pool.js';
import { readiness } from './ready.js';
import { config } from './config.js';

gauge('krik_connected_fans', 'Sockets open on this instance', [], (metric) => metric.set(viewers()));

gauge('krik_last_ball_age_seconds', 'Time since the newest ball of each match being played', ['match'], (metric) => {
  metric.reset();
  for (const match of listMatches()) {
    const last = match.events.at(-1)?.ts;
    if (last && (match.repeats || match.status === 'live')) metric.set({ match: match.id }, (Date.now() - last) / 1000);
  }
});

gauge('krik_queue_jobs', 'Jobs waiting, running and given up on', ['kind', 'status'], async (metric) => {
  // A database that is down must not take the other metrics with it.
  const found = await query('SELECT kind, status, count(*)::int AS n FROM jobs GROUP BY kind, status').catch(() => null);
  if (!found) return;
  metric.reset();
  for (const { kind, status, n } of found.rows) metric.set({ kind, status }, n);
});

export function requests(req, res, next) {
  // A proxy's id is kept if it is plainly an id; anything else is replaced.
  const given = String(req.headers['x-request-id'] ?? '');
  const requestId = /^[\w-]{8,64}$/.test(given) ? given : crypto.randomUUID();
  res.set('X-Request-Id', requestId);
  req.requestId = requestId;
  const began = process.hrtime.bigint();
  res.on('finish', () => {
    // The route as declared, never the address: that can carry ids and search words.
    const route = req.route ? `${req.baseUrl}${req.route.path}` : 'other';
    const seconds = Number(process.hrtime.bigint() - began) / 1e9;
    httpSeconds.observe({ method: req.method, route, status: res.statusCode }, seconds);
    const quiet = route === '/api/health' || route === '/api/ready' || route === 'other';
    log[quiet && res.statusCode < 500 ? 'debug' : 'info']('request',
      { requestId, method: req.method, route, status: res.statusCode, ms: Math.round(seconds * 1000) });
  });
  context.run({ requestId }, next);
}

const sameSecret = (given, wanted) => given.length === wanted.length
  && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(wanted));

export function mountOps(app) {
  app.get('/api/ready', async (_req, res) => {
    const { ready, body } = await readiness();
    res.status(ready ? 200 : 503).set('Cache-Control', 'no-store').json(body);
  });
  app.get('/metrics', async (req, res, next) => {
    if (!config.metricsToken) return next(); // off: as if there were no such page
    const given = (req.headers.authorization ?? '').replace(/^Bearer /, '');
    if (!sameSecret(given, config.metricsToken)) return res.status(401).set('WWW-Authenticate', 'Bearer').end();
    res.set({ 'Content-Type': registry.contentType, 'Cache-Control': 'no-store' }).send(await registry.metrics());
  });
}
