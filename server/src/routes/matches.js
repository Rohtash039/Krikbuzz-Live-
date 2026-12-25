import { Router } from 'express';
import { HttpError } from '../http.js';
import { requireAuth, signedInId } from '../auth.js';
import { staffRoute } from '../staff.js';
import { idFrom } from './admin.js';
import { findRecord, scheduledMatches, finishedMatches, summaryOf } from '../core/records.js';
import { fixtureFor } from '../sim/players.js';
import { ensureMatch, listMatches, ballsSince, runBalls, wire } from '../core/store.js';
import { reads } from '../reads.js';
import { predict, myPredictions } from '../core/predictions.js';
import { describe, scorecardJson, scorecardPacked } from '../core/views.js';
import { board, periodOf } from '../core/boards.js';
import { limiter } from '../core/ratelimit.js';
import { perAddress, limits } from '../limits.js';
import { pool, query } from '../db/pool.js';
import { chatPage, slowSecondsOf, assertCanPost, addMessage, react, report, resolveReports } from '../core/chat.js';
import { review } from '../ai/moderation.js';
import { ask } from '../ai/ask/index.js';
import { summaries } from '../ai/summary.js';
import { publish } from '../realtime/bus.js';
import { bowl, record } from '../sim/writer.js';
import { prepare, stateAfter } from '../sources/manual.js';
import { replay, Impossible } from '../../../shared/corrections.js';
import { subscribe, unsubscribe, preferences, vapidPublicKey } from '../push.js';
import { moderationResults } from '../metrics.js';

export const matchRoutes = Router();

// Live data is checked against its ETag on every use; a finished run's record barely changes.
const LIVE = 'no-cache';
const RECORD = 'public, max-age=60';

const chatLimit = limiter('chat', 5, 10_000);
const reactLimit = limiter('react', 30, 10_000);
const reportLimit = limiter('report', 10, 60_000);
const askByAddress = perAddress('ask', limits.askPerIp, 'Too many questions, try again shortly');
const pushByAddress = perAddress('push', limits.pushPerIp);

// An id is a live channel, or failing that the record of a finished or scheduled match.
matchRoutes.param('id', async (req, _res, next, id) => {
  req.match = await ensureMatch(id);
  if (!req.match) req.record = await findRecord(id);
  next(req.match || req.record ? undefined : new HttpError(404, 'Match not found'));
});

/** For everything only a live match can do. */
function channel(req, _res, next) {
  next(req.match ? undefined : new HttpError(409, 'This match is not being played'));
}

/** The logged events of a recorded run, or of a match that never had a channel. */
async function recordedEvents(record, since = 0) {
  const { rows } = await query(
    'SELECT data FROM balls WHERE match_id = $1 AND run = $2 AND seq > $3 ORDER BY seq',
    [record.channelId ?? record.id, record.run ?? 1, since]);
  return rows.map((r) => r.data);
}

/** What is live, then what is scheduled, then results. `before` pages back through results. */
matchRoutes.get('/', async (req, res) => {
  const before = req.query.before ? new Date(/** @type {any} */ (req.query.before)) : null;
  if (before && Number.isNaN(before.getTime())) throw new HttpError(400, 'before is not a date');
  const playing = listMatches().filter((m) => m.repeats || ['live', 'innings_break'].includes(m.status));
  const [results, scheduled] = await Promise.all([
    reads(`lists:results:${before?.getTime() ?? ''}`, () => finishedMatches({ before })),
    reads('lists:scheduled', scheduledMatches),
  ]);
  const demo = playing.find((m) => m.repeats);
  const run = demo?.state?.run ?? 1;
  res.set('Cache-Control', LIVE).json({
    matches: [
      ...(before ? [] : [...playing.sort((x, y) => Number(y.repeats) - Number(x.repeats)).map(describe),
        ...scheduled.map(summaryOf)]),
      ...results.map(summaryOf),
    ],
    // The demo's schedule is fixed, so its next matches are known.
    fixtures: before ? [] : [1, 2, 3].map((n) => ({ run: run + n, teams: fixtureFor(run + n) })),
    nextBefore: results.length === 20 ? results.at(-1).completedAt : null,
  });
});

matchRoutes.get('/:id', (req, res) => res.json({ match: req.match ? describe(req.match) : summaryOf(req.record) }));

/** `limit` is optional: without it, everything since `since` comes back, as it always has. */
matchRoutes.get('/:id/balls', async (req, res) => {
  const since = Number(req.query.since ?? 0);
  if (!Number.isInteger(since) || since < 0) throw new HttpError(400, 'since must be a non-negative integer');
  const limit = req.query.limit === undefined ? null : Number(req.query.limit);
  if (limit !== null && !(Number.isInteger(limit) && limit >= 1 && limit <= 1000)) {
    throw new HttpError(400, 'limit must be from 1 to 1000');
  }
  // `balls` holds balls only, as before; anything else a scorer recorded is listed beside it.
  let log = req.match ? ballsSince(req.match, since) : await recordedEvents(req.record, since);
  let next = '';
  if (limit !== null && log.length > limit) {
    log = log.slice(0, limit);
    next = `,"next":${log.at(-1).seq}`; // the `since` of the following page
  }
  const balls = log.filter((e) => e.type === 'ball');
  const others = log.length === balls.length ? '' : `,"events":[${log.filter((e) => e.type !== 'ball').map(wire).join(',')}]`;
  res.set('Cache-Control', req.match ? LIVE : RECORD).type('json').send(`{"balls":[${balls.map(wire).join(',')}]${others}${next}}`);
});

matchRoutes.get('/:id/scorecard', async (req, res) => {
  const { match, record } = req;
  if (match) {
    res.set('Cache-Control', LIVE).vary('Accept-Encoding').type('json');
    const encoding = req.acceptsEncodings('br', 'gzip');
    if (!encoding) return res.send(scorecardJson(match));
    return res.set('Content-Encoding', encoding).send(scorecardPacked(match, encoding));
  }
  const log = await recordedEvents(record);
  return res.set('Cache-Control', RECORD).json({
    match: summaryOf(record), lastSeq: 0, state: record.scorecard,
    recentBalls: replay(log).events.filter((e) => e.type === 'ball'), // empty once they are past retention
    lastOutcome: null,
  });
});

// Each of these is shared between everyone who asks within a second.
function summariesOf(req) {
  const id = req.match?.id ?? req.record.channelId ?? req.record.id;
  const run = req.match ? req.match.state?.run : req.record.run ?? 1;
  return reads(`summaries:${id}:${run}`, () => summaries(id, run, req.match ? undefined : { only: true }));
}

function boardOf(req, period) {
  const matchId = req.match?.id ?? req.record.channelId ?? req.record.id;
  const run = period === 'match' ? (req.match ? req.match.state?.run ?? 1 : req.record.run ?? 1) : null;
  return reads(`board:${matchId}:${period}:${run}`, () => board({ period, matchId, run }));
}

/** What a signed-in fan sees is their own (their reactions, their blocks), so it is never shared. */
/** @param {any} req @param {number | null} viewerId @param {number | null} [before] */
function chatOf(req, viewerId, before = null) {
  const load = async () => ({
    ...(await chatPage(req.match.id, { before, viewerId })),
    slowSeconds: await slowSecondsOf(req.match.id),
  });
  return viewerId || before ? load() : reads(`chat:${req.match.id}:`, load);
}

const perViewer = (viewerId) => (viewerId ? 'private, no-cache' : LIVE);

matchRoutes.get('/:id/summaries', async (req, res) => {
  res.set('Cache-Control', LIVE).json({ summaries: await summariesOf(req) });
});

/** What a page missed while its socket was down, in one request rather than three. */
matchRoutes.get('/:id/catch-up', channel, async (req, res) => {
  const viewerId = await signedInId(req);
  const [found, leaderboard, chat] = await Promise.all([summariesOf(req), boardOf(req, 'all'), chatOf(req, viewerId)]);
  res.set('Cache-Control', perViewer(viewerId)).json({ summaries: found, leaderboard, ...chat });
});

staffRoute(matchRoutes, 'post', '/:id/simulate', { action: 'match.simulate' }, async (req) => {
  if (!req.match) throw new HttpError(409, 'This match is over');
  if (req.match.source !== 'simulator') throw new HttpError(409, 'This match is scored by hand');
  const body = req.body ?? {};
  const count = Number(body.count ?? 1);
  if (!Number.isInteger(count) || count < 1 || count > 36) throw new HttpError(400, 'count must be 1-36');
  const override = {};
  if (body.runs != null) {
    if (![0, 1, 2, 3, 4, 6].includes(body.runs)) throw new HttpError(400, 'runs must be 0, 1, 2, 3, 4 or 6');
    override.runs = body.runs;
  }
  if (body.extraType != null) {
    if (!['wide', 'noball', 'bye', 'legbye'].includes(body.extraType)) throw new HttpError(400, 'Unknown extraType');
    override.extraType = body.extraType;
  }
  if (body.wicket) override.wicket = true;
  const balls = [];
  for (let i = 0; i < count; i++) balls.push(await bowl(req.match.id, override));
  return { body: { balls }, target: `match:${req.match.id}`, detail: { count, ...override } };
});

matchRoutes.post('/:id/predictions', requireAuth, channel, async (req, res) => {
  res.status(201).json({ prediction: await predict(req.user.id, req.match.id, req.body) });
});

matchRoutes.get('/:id/predictions', requireAuth, channel, async (req, res) => {
  res.json({ predictions: await myPredictions(req.user.id, req.match.id) });
});

/** `period`: match (the one being played, or this finished one), week, or all (the default). */
matchRoutes.get('/:id/leaderboard', async (req, res) => {
  const leaderboard = await boardOf(req, periodOf(req.query.period));
  res.set('Cache-Control', LIVE).json({ leaderboard });
});

matchRoutes.get('/:id/chat', channel, async (req, res) => {
  const before = req.query.before ? idFrom(req.query.before) : null;
  const viewerId = await signedInId(req);
  res.set('Cache-Control', perViewer(viewerId)).json(await chatOf(req, viewerId, before));
});

matchRoutes.post('/:id/chat', requireAuth, channel, async (req, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!text || text.length > 300) throw new HttpError(400, 'Message must be 1-300 characters');
  const replyTo = req.body.replyTo == null ? null : idFrom(req.body.replyTo);
  // Rate limit first, on receipt, so slow moderation can't stretch the window.
  const wait = await chatLimit(String(req.user.id));
  if (wait) {
    throw new HttpError(429, 'Slow down: 5 messages per 10 seconds',
      { 'Retry-After': String(Math.ceil(wait / 1000)) });
  }
  await assertCanPost(pool, req.user, req.match.id); // before spending a model call on it
  const verdict = await review(text);
  moderationResults.inc({ verdict });
  if (verdict === 'abusive') throw new HttpError(422, 'Message blocked by moderation. Keep it friendly.');
  const message = await addMessage({
    matchId: req.match.id, user: req.user, text, replyTo, needsCheck: verdict === 'unsure',
  });
  await publish({ type: 'chat', matchId: req.match.id, message });
  res.status(201).json({ message });
});

matchRoutes.put('/:id/chat/:messageId/reactions', requireAuth, channel, async (req, res) => {
  if (await reactLimit(String(req.user.id))) throw new HttpError(429, 'Too many requests, try again shortly');
  const id = idFrom(req.params.messageId);
  const reactions = await react(req.match.id, id, req.user, req.body?.reaction, req.body?.on !== false);
  await publish({ type: 'chat_reaction', matchId: req.match.id, id, reactions });
  res.json({ reactions });
});

matchRoutes.post('/:id/chat/:messageId/report', requireAuth, channel, async (req, res) => {
  if (await reportLimit(String(req.user.id))) throw new HttpError(429, 'Too many requests, try again shortly');
  await report(req.match.id, idFrom(req.params.messageId), req.user.id, req.body?.reason);
  res.status(201).json({ ok: true });
});

/** What a source needs to know about a match to check an entry. */
const context = (match, state) => ({
  state, run: 1, teams: match.teams, squads: match.squads, maxOvers: match.maxOvers,
});

function byHand(match) {
  if (!match) throw new HttpError(409, 'This match is over');
  if (match.source === 'simulator') throw new HttpError(409, 'This match is simulated, not scored by hand');
  if (match.status === 'scheduled') throw new HttpError(409, 'Start the match first');
}

const expected = (req) => {
  if (!Number.isInteger(req.body?.expectedSeq)) throw new HttpError(400, 'expectedSeq is required');
  return req.body.expectedSeq;
};

staffRoute(matchRoutes, 'post', '/:id/events', { action: 'match.event' }, async (req) => {
  byHand(req.match);
  const event = await record(req.match.id, ({ match }) => prepare(req.body, context(match, match.state)),
    { expectedSeq: expected(req) });
  return { body: { event }, target: `match:${req.match.id}`, detail: { seq: event.seq, type: event.type } };
});

/**
 * Puts one entry right: `replacement` as a new entry, or null to take it back (undo). The old
 * one stays in the log, and everything after it is worked out again.
 */
function correction({ match }, { target, replacement }) {
  const log = match.events;
  const { events } = replay(log);
  const index = events.findIndex((e) => e.seq === target);
  if (index < 0) throw new HttpError(404, 'There is no such entry to correct');
  const fixed = replacement
    ? prepare(replacement, context(match, stateAfter(events.slice(0, index))))
    : null;
  const event = { type: 'correction', run: 1, target, replacement: fixed };
  replay([...log, { ...event, seq: log.at(-1).seq + 1 }]); // refuses a change that breaks later entries
  return event;
}

staffRoute(matchRoutes, 'post', '/:id/corrections', { action: 'match.correct' }, async (req) => {
  byHand(req.match);
  const { target, replacement = null } = req.body ?? {};
  const event = await record(req.match.id, (at) => correction(at, { target, replacement }), { expectedSeq: expected(req) })
    .catch((err) => {
      throw err instanceof Impossible ? new HttpError(409, err.message) : err;
    });
  return { body: { event }, target: `match:${req.match.id}`, detail: { seq: event.seq, corrected: target } };
});

staffRoute(matchRoutes, 'delete', '/:id/chat/:messageId', { action: 'chat.remove', roles: ['admin', 'moderator'] },
  async (req) => {
    if (!req.match) throw new HttpError(404, 'Message not found');
    const id = idFrom(req.params.messageId);
    // Hidden, not destroyed: what was said stays on record.
    const { rowCount } = await query(
      `UPDATE chat SET removed_at = now(), removed_reason = 'moderator'
        WHERE id = $1 AND match_id = $2 AND removed_at IS NULL`,
      [id, req.match.id]);
    if (!rowCount) throw new HttpError(404, 'Message not found');
    await resolveReports(id);
    await publish({ type: 'chat_removed', matchId: req.match.id, id });
    return { body: { ok: true }, target: `message:${id}`, detail: { match: req.match.id } };
  });

matchRoutes.post('/:id/ask', askByAddress, channel, async (req, res) => {
  const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
  if (!question || question.length > 300) throw new HttpError(400, 'Question must be 1-300 characters');
  const { state } = req.match;
  res.json(await ask(question, { state, balls: state ? runBalls(req.match) : [], squads: req.match.squads }));
});

matchRoutes.get('/:id/push-key', channel, (_req, res) => res.json({ publicKey: vapidPublicKey() }));

matchRoutes.post('/:id/push', pushByAddress, channel, async (req, res) => {
  await subscribe(req.match.id, req.body, await signedInId(req));
  res.status(201).json({ ok: true });
});

matchRoutes.post('/:id/push/preferences', pushByAddress, async (req, res) => {
  const found = await preferences(req.match?.id ?? req.record.id, req.body);
  if (!found) throw new HttpError(404, 'Not found');
  res.json(found);
});

matchRoutes.delete('/:id/push', pushByAddress, async (req, res) => {
  await unsubscribe(req.body);
  res.json({ ok: true });
});
