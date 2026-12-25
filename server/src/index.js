import http from 'node:http';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import compression from 'compression';
import { config } from './config.js';
import { HttpError, errors } from './http.js';
import { pages } from './pages.js';
import { forgetReads } from './reads.js';
import { securityHeaders, noStore } from './security.js';
import { closePools, query } from './db/pool.js';
import { migrate } from './db/migrate.js';
import { seedCatalogue } from './core/catalogue.js';
import { backfill } from './core/archive.js';
import { seedAdmin } from './auth.js';
import { sync, onBall, ingest, getMatch, changed, reload } from './core/store.js';
import { startBus, onMessage, stopBus } from './realtime/bus.js';
import { attachHub, broadcast, broadcastBall } from './realtime/hub.js';
import { startSync, startSimulator, stopSimulator, isLeader } from './sim/leader.js';
import { loadTemplates, generateTemplates } from './ai/commentary.js';
import { summarise } from './ai/summary.js';
import { startPresence, notePresence, watched } from './realtime/presence.js';
import { forget } from './core/sessions.js';
import { llmEnabled } from './ai/llm.js';
import { board } from './core/boards.js';
import { coalesce } from './core/coalesce.js';
import { fillIfStale } from './core/totals.js';
import { initPush } from './push.js';
import { authRoutes } from './routes/auth.js';
import { matchRoutes } from './routes/matches.js';
import { meRoutes } from './routes/me.js';
import { adminRoutes } from './routes/admin.js';
import { catalogueRoutes } from './routes/catalogue.js';
import { leagueRoutes } from './routes/leagues.js';
import { moderationRoutes } from './routes/moderation.js';
import { enqueue } from './core/jobs.js';
import { startWorkers } from './workers.js';
import { log, report, safeError, frames } from './log.js';
import { requests, mountOps } from './ops.js';
import { ballWatch, alerter } from './alerts.js';
import { lastDemoBall } from './ready.js';
import { initTracking, track, flushTracking } from './tracking.js';

const web = config.role !== 'worker';
const worker = config.role !== 'web';

// A bug nothing caught: say so, safely, and let the host start a fresh process.
process.on('uncaughtException', (err) => {
  log.error('uncaught exception', { ...safeError(err), at: frames(err) });
  track(err);
  flushTracking().finally(() => process.exit(1));
});

await initTracking(config.sentryDsn);
await migrate();
await seedCatalogue();
await backfill();
await fillIfStale();
await seedAdmin();
await loadTemplates();
await initPush();
startBus();
startPresence();
await sync();

// Picks up templates generated elsewhere (npm run warm, or an earlier leader).
setInterval(() => loadTemplates().catch(report('templates')), 5 * 60_000).unref();

const stopWorkers = worker ? startWorkers() : async () => {};

// Side effects of a new ball. None of these are awaited by the feed.
onBall((match, event) => {
  broadcastBall(match.id, event);
  if (!isLeader()) return;
  // A correction can change any innings; anything else only the one in progress.
  const innings = event.type === 'correction' ? match.state?.innings : match.state?.innings.slice(-1);
  for (const inn of innings ?? []) {
    if (inn.complete) summarise(match.id, event.run, structuredClone(inn), { watched: watched() }).catch(report('summary'));
  }
  // A line written for this wicket is only worth paying for while somebody is there to read it.
  if (event.type === 'ball' && event.wicket && llmEnabled() && watched()) enqueue('wicket', event).catch(report('wicket'));
});

// Overs can be scored in a burst (several predictions of several matches, or an admin's
// simulate), and each instance reads the board once for all of them.
const publishBoard = coalesce(async (matchId) => {
  broadcast(matchId, { type: 'leaderboard', leaderboard: await board({ matchId }) });
}, 1000);

onMessage(async (message) => {
  const { type, matchId } = message;
  forgetReads(message);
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
    else if (type === 'scored' && web) publishBoard(matchId);
    else if (type === 'commentary') {
      const { ballSeq, text, source } = message;
      const ball = getMatch(matchId)?.events.find((b) => b.seq === ballSeq);
      if (!ball) return;
      Object.assign(ball, { commentary: text, commentarySource: source });
      changed(getMatch(matchId), ball);
      broadcast(matchId, { type, ballSeq, text, source });
      if (isLeader()) {
        await query('UPDATE balls SET data = $3 WHERE match_id = $1 AND seq = $2', [matchId, ballSeq, ball]);
      }
    }
  } catch (err) {
    log.error('bus message failed', { type, ...safeError(err) });
  }
});

const app = express();
app.disable('x-powered-by');
app.use(requests);
app.use(securityHeaders);
// Never where a response holds a token: compression would help an attacker guess at it.
app.use(compression({ filter: (req, res) => !req.originalUrl.startsWith('/api/auth') && compression.filter(req, res) }));
app.use(['/api/auth', '/api/me', '/api/admin', '/api/moderation'], noStore);
app.use(express.json({ limit: '10kb' }));

app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
mountOps(app); // before the pages, which would otherwise answer these
if (web) serveWeb();
app.use(errors);

function serveWeb() {
  app.use('/api/auth', authRoutes);
  app.use('/api/me', meRoutes);
  app.use('/api/leagues', leagueRoutes);
  app.use('/api/moderation', moderationRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api', catalogueRoutes);
  app.use('/api/matches', matchRoutes);
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found')));

  const dist = config.clientDist ? resolve(config.clientDist) : fileURLToPath(new URL('../../client/dist', import.meta.url));
  if (!existsSync(dist)) return;
  // The page itself is served below, with its canonical address written in.
  app.use(express.static(dist, {
    index: false,
    setHeaders: (res, file) => {
      res.set('Cache-Control', file.includes('assets') ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  }));
  // A script from an older build is gone: say so, rather than answer with the page.
  app.use('/assets', (_req, res) => res.status(404).type('text').send('Not found'));
  app.use(pages(dist));
}

const server = http.createServer(app);
const drainSockets = web ? attachHub(server) : async () => {};
let stopSync = () => {};
// A whole crowd reconnects at once after a blip. Node's default queue of 511 would overflow, and
// the rest would wait for TCP to retry, seconds later. (The system may hold this lower.)
server.listen({ port: config.port, backlog: 4096 }, () => {
  log.info('listening', { role: config.role, port: config.port });
  stopSync = startSync();
  if (web && config.simEnabled) {
    setInterval(ballWatch({
      lastBallAt: lastDemoBall, notify: alerter(config.alertWebhookUrl),
      afterMs: config.alertAfterMs, graceMs: config.alertGraceMs,
    }), 1000).unref();
  }
  if (!worker) return;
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
  setTimeout(() => process.exit(0), 10_000).unref(); // whatever is stuck
  const jobsDone = stopWorkers();
  await stopSimulator(); // releases the leader lock so the next instance takes over
  await drainSockets(config.ws.drainMs);
  server.close();
  await jobsDone;
  stopSync(); // until now balls still reached the sockets being closed
  await stopBus();
  await closePools().catch(() => {});
  await flushTracking();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
