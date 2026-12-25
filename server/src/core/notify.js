// Alerts go through the job queue: one job when something happens, sent in batches, so there is
// no limit on subscribers and a crash loses nothing. Only failures are tried again.
import { outcomeOf } from '../../../shared/scorecard.js';
import { notificationText } from '../../../shared/notify-text.js';
import { query, transaction } from '../db/pool.js';
import { complete, enqueue } from './jobs.js';
import { workOnce } from './worker.js';
import { sendPush } from '../push.js';
import { log } from '../log.js';

export const BATCH = 200;
const AT_ONCE = 20;
const ATTEMPTS = 3;
const RETRY_MS = 20_000;
const STALE_MS = 2 * 60_000; // news this old is no use
const GAP = '60 seconds'; // between wicket alerts, for one browser

/** What just happened that someone may want to hear. Corrections announce nothing. */
export function momentsOf(event, before, state) {
  if (event.type === 'correction' || !state) return [];
  const same = before?.run === state.run;
  const kinds = [];
  if (event.type === 'ball') {
    if (!same || !before.innings.length) kinds.push('start');
    if (event.wicket) kinds.push('wicket');
  }
  if (state.complete) {
    if (!(same && before.complete)) kinds.push('result');
  } else if (state.innings.at(-1)?.complete && !(same && before.innings.at(-1)?.complete)) kinds.push('break');
  return kinds;
}

/** Queues the alerts for `event`, inside the writer's transaction. */
export async function announce(client, matchId, teams, event, before, state) {
  const inn = state?.innings.at(-1);
  for (const kind of momentsOf(event, before, state)) {
    const facts = {
      run: event.run,
      batter: event.wicket?.playerOut,
      team: inn?.battingTeam, runs: inn?.runs, wickets: inn?.wickets, overs: inn?.overs,
      teams: inn ? [state.innings[0].battingTeam, state.innings[0].bowlingTeam] : teams ?? [],
      outcome: outcomeOf(state),
    };
    await client.query(
      `INSERT INTO jobs (kind, payload) SELECT 'notify', $1::jsonb
        WHERE EXISTS (SELECT 1 FROM push_subscriptions WHERE $2 = ANY(events))`,
      [JSON.stringify({ matchId, kind, facts, at: Date.now() }), kind]);
  }
}

/** The next batch, by endpoint, of those who asked for this and are not in their quiet hours. */
async function audience({ matchId, kind, facts, after = '' }) {
  const { rows } = await query(
    `SELECT endpoint, data, lang FROM push_subscriptions s
       CROSS JOIN LATERAL (SELECT (EXTRACT(hour FROM now() AT TIME ZONE s.tz) * 60
                                  + EXTRACT(minute FROM now() AT TIME ZONE s.tz))::int AS minute) local
      WHERE s.endpoint > $1 AND $2 = ANY(s.events)
        AND (s.match_id = $3 OR s.teams && ARRAY(SELECT id FROM teams WHERE name = ANY($4)))
        AND NOT COALESCE(CASE
              WHEN s.quiet_from < s.quiet_to THEN local.minute >= s.quiet_from AND local.minute < s.quiet_to
              WHEN s.quiet_from > s.quiet_to THEN local.minute >= s.quiet_from OR local.minute < s.quiet_to
            END, false)
        AND ($2 <> 'wicket' OR s.last_sent_at IS NULL OR s.last_sent_at < now() - interval '${GAP}')
      ORDER BY s.endpoint LIMIT ${BATCH}`,
    [after, kind, matchId, facts.teams]);
  return rows;
}

/**
 * Delivery is at least once: a worker that stops after sending but before this job is finished
 * leaves it to be sent again (the notification's tag makes the second replace the first).
 */
async function handle(job, send) {
  const { matchId, kind, facts, at, only, attempt = 1 } = job.payload;
  if (Date.now() - at > STALE_MS) return;
  const rows = only
    ? (await query('SELECT endpoint, data, lang FROM push_subscriptions WHERE endpoint = ANY($1)', [only])).rows
    : await audience(job.payload);

  const sent = [];
  const dead = [];
  const failed = [];
  for (let i = 0; i < rows.length; i += AT_ONCE) {
    await Promise.all(rows.slice(i, i + AT_ONCE).map(async ({ endpoint, data, lang }) => {
      const payload = JSON.stringify({
        ...notificationText(kind, facts, lang), url: `/matches/${matchId}`,
        tag: `match-${matchId}-${facts.run}`, // one per match: the next match does not replace it
      });
      try {
        await send(data, payload);
        sent.push(endpoint);
      } catch (err) {
        (err.statusCode === 404 || err.statusCode === 410 ? dead : failed).push(endpoint);
      }
    }));
  }
  if (sent.length) await query('UPDATE push_subscriptions SET last_sent_at = now() WHERE endpoint = ANY($1)', [sent]);
  if (dead.length) await query('DELETE FROM push_subscriptions WHERE endpoint = ANY($1)', [dead]);
  // What comes next is queued in the same transaction that finishes this job, so a crash can
  // neither lose the rest of the list nor run it twice over.
  await transaction(async (client) => {
    if (!only && rows.length === BATCH) {
      await enqueue('notify', { matchId, kind, facts, at, after: rows.at(-1).endpoint }, { db: client });
    }
    if (failed.length && attempt < ATTEMPTS) {
      await enqueue('notify', { matchId, kind, facts, at, only: failed, attempt: attempt + 1 }, { db: client, delayMs: RETRY_MS });
    }
    await complete([job], client);
  });
  if (failed.length && attempt >= ATTEMPTS) log.warn('notifications given up', { count: failed.length, tries: ATTEMPTS });
}

export const deliverNotifications = ({ send = sendPush } = {}) => workOnce('notify', (job) => handle(job, send),
  { batch: 5, each: true, maxAttempts: ATTEMPTS, baseMs: RETRY_MS });
