import http from 'node:http';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { config } from './config.js';
import { canonicalPath } from '../../shared/site.js';
import { codeFor } from '../../shared/errors.js';
import { HttpError } from './http.js';
import { securityHeaders, noStore } from './security.js';
import { pool, query } from './db/pool.js';
import { migrate } from './db/migrate.js';
import { seedCatalogue } from './core/catalogue.js';
import { backfill } from './core/archive.js';
import { seedAdmin } from './auth.js';
import { sync, onBall, ingest, getMatch, changed, reload } from './core/store.js';
import { startBus, onMessage, stopBus, publish } from './realtime/bus.js';
import { attachHub, broadcast, broadcastBall } from './realtime/hub.js';
import { startSimulator, stopSimulator, isLeader } from './sim/leader.js';
import { loadTemplates, generateTemplates, createWicketWriter } from './ai/commentary.js';
import { summarise } from './ai/summary.js';
import { startPresence, notePresence, watched } from './realtime/presence.js';
import { forget } from './core/sessions.js';
import { llmEnabled } from './ai/llm.js';
import { recheck } from './ai/moderation.js';
import { board } from './core/boards.js';
import { initPush } from './push.js';
import { deliverNotifications } from './core/notify.js';
import { authRoutes } from './routes/auth.js';
import { matchRoutes } from './routes/matches.js';
import { meRoutes } from './routes/me.js';
import { adminRoutes } from './routes/admin.js';
import { catalogueRoutes } from './routes/catalogue.js';
import { leagueRoutes } from './routes/leagues.js';
import { moderationRoutes } from './routes/moderation.js';
import { deliverEmails, mailAvailable } from './core/mail.js';

const report = (label) => (err) => console.error(`${label}:`, err.message);

await migrate();
await seedCatalogue();
await backfill();
await seedAdmin();
await loadTemplates();
await initPush();
startBus();
startPresence();
await sync();

const wickets = createWicketWriter({
  isWatched: () => isLeader() && watched(),
  onLine: (ball, text) => publish({
    type: 'commentary', matchId: ball.matchId, ballSeq: ball.seq, text, source: 'ai_live',
  }),
});
// Picks up templates generated elsewhere (npm run warm, or an earlier leader).
setInterval(() => loadTemplates().catch(report('templates')), 5 * 60_000).unref();

// Late moderation. Any instance may run it: each job is claimed by only one.
if (llmEnabled()) {
  const onRemove = (matchId, id) => publish({ type: 'chat_removed', matchId, id });
  setInterval(() => recheck({ onRemove }).catch(report('moderation')), 3000).unref();
} else {
  console.warn('moderation: no LLM key, so only the local rules apply and nothing is rechecked');
}

if (mailAvailable()) {
  let sending = false;
  setInterval(async () => {
    if (sending) return;
    sending = true;
    await deliverEmails().catch(report('email'));
    sending = false;
  }, 1000).unref();
} else {
  console.warn('email: no provider configured, so verification and password reset are unavailable');
}

if (config.pushWorker) {
  let pushing = false;
  setInterval(async () => {
    if (pushing) return;
    pushing = true;
    await deliverNotifications().catch(report('push'));
    pushing = false;
  }, 1000).unref();
}

// Side effects of a new ball. None of these are awaited by the feed.
onBall((match, event) => {
  broadcastBall(match.id, event);
  if (!isLeader()) return;
  // A correction can change any innings; anything else only the one in progress.
  const innings = event.type === 'correction' ? match.state?.innings : match.state?.innings.slice(-1);
  for (const inn of innings ?? []) {
    if (inn.complete) summarise(match.id, event.run, structuredClone(inn), { watched: watched() }).catch(report('summary'));
  }
  if (event.type === 'ball') wickets.add(event);
});

onMessage(async (message) => {
  const { type, matchId } = message;
  try {
    if (type === 'presence') notePresence(message);
    else if (type === 'auth_changed') forget(message);
    else if (type === 'ball') await ingest(matchId, message.ball);
    else if (type === 'match_changed') await reload(matchId);
    else if (type === 'chat') broadcast(matchId, { type, ...message.message });
    else if (type === 'chat_removed') broadcast(matchId, { type, id: message.id });
    else if (type === 'chat_reaction') broadcast(matchId, { type, id: message.id, reactions: message.reactions });
    else if (type === 'chat_settings') broadcast(matchId, { type, slowSeconds: message.slowSeconds });
    else if (type === 'summary') broadcast(matchId, { type, ...message.summary });
    else if (type === 'scored') broadcast(matchId, { type: 'leaderboard', leaderboard: await board({ matchId }) });
    else if (type === 'commentary') {
      const { ballSeq, text, source } = message;
      const ball = getMatch(matchId)?.events.find((b) => b.seq === ballSeq);
      if (!ball) return;
      Object.assign(ball, { commentary: text, commentarySource: source });
      changed(ball);
      broadcast(matchId, { type, ballSeq, text, source });
      if (isLeader()) {
        await query('UPDATE balls SET data = $3 WHERE match_id = $1 AND seq = $2', [matchId, ballSeq, ball]);
      }
    }
  } catch (err) {
    console.error(`bus ${type}:`, err.message);
  }
});

const app = express();
app.disable('x-powered-by');
app.use(securityHeaders);
app.use(['/api/auth', '/api/me', '/api/admin', '/api/moderation'], noStore);
app.use(express.json({ limit: '10kb' }));

app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
app.use('/api/auth', authRoutes);
app.use('/api/me', meRoutes);
app.use('/api/leagues', leagueRoutes);
app.use('/api/moderation', moderationRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api', catalogueRoutes);
app.use('/api/matches', matchRoutes);
app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found')));

const dist = config.clientDist ? resolve(config.clientDist) : fileURLToPath(new URL('../../client/dist', import.meta.url));
if (existsSync(dist)) {
  // The page itself is served below, with its canonical address written in.
  app.use(express.static(dist, {
    index: false,
    setHeaders: (res, file) => {
      res.set('Cache-Control', file.includes('assets') ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  }));
  // A script from an older build is gone: say so, rather than answer with the page.
  app.use('/assets', (_req, res) => res.status(404).type('text').send('Not found'));
  const site = (config.appUrl ?? '').replace(/\/$/, ''); // never taken from the Host header
  app.use(async (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const html = await readFile(join(dist, 'index.html'), 'utf8');
    const path = canonicalPath(req.path); // only known routes, so nothing to escape
    res.set('Cache-Control', 'no-cache').type('html')
      .send(path ? html.replace('</head>', `<link rel="canonical" href="${site}${path}">\n</head>`) : html);
  });
}

app.use((err, _req, res, _next) => {
  const status = err.status ?? 500;
  if (status >= 500) console.error(err);
  if (err.headers) res.set(err.headers);
  // Only our own messages go out; anything unexpected stays in the log.
  if (status >= 500 && !(err instanceof HttpError)) return res.status(status).json({ error: 'Something went wrong' });
  res.status(status).json({ error: err.message, ...codeFor(err.message) });
});

const server = http.createServer(app);
const closeHub = attachHub(server);
server.listen(config.port, () => {
  console.log(`krikbuzz listening on :${config.port}`);
  startSimulator();
  if (!config.commentaryWarmup || !llmEnabled()) return;
  // Runs once, as soon as this instance holds the simulator lock.
  const waiting = setInterval(() => {
    if (!isLeader()) return;
    clearInterval(waiting);
    generateTemplates().catch(report('templates'));
  }, 10_000);
  waiting.unref();
});

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  setTimeout(() => process.exit(0), 5000).unref();
  wickets.stop();
  await stopSimulator(); // releases the leader lock so the next instance takes over
  closeHub();
  server.close();
  await stopBus();
  await pool.end().catch(() => {});
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
