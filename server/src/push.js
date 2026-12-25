// Web push subscriptions. VAPID keys come from env, or are generated once and kept in the database.
import * as webpush from 'web-push';
import { config } from './config.js';
import { query } from './db/pool.js';
import { HttpError } from './http.js';

const HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|web\.push\.apple\.com)$/;
let publicKey = null;


export const vapidPublicKey = () => publicKey;

export async function initPush() {
  /** @type {any} */
  let keys = config.vapid;
  if (!keys) {
    await query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      ['vapid', webpush.generateVAPIDKeys()]);
    keys = (await query('SELECT value FROM settings WHERE key = $1', ['vapid'])).rows[0].value;
  }
  webpush.setVapidDetails(config.vapidSubject, keys.publicKey, keys.privateKey);
  publicKey = keys.publicKey;
}

/** Only real browser push services, so the server can't be pointed at arbitrary URLs. */
export function validSubscription(sub) {
  try {
    const url = new URL(sub.endpoint);
    return url.protocol === 'https:' && HOSTS.test(url.hostname) &&
      typeof sub.keys?.p256dh === 'string' && typeof sub.keys?.auth === 'string';
  } catch {
    return false;
  }
}

// The subscription's own secret proves who it belongs to: an endpoint alone may have leaked.
const NOT_YOURS = 'That subscription belongs to another browser';

export const EVENTS = ['wicket', 'break', 'result', 'start'];

/** @type {(message: string) => never} */
const fail = (message) => { throw new HttpError(400, message); };

/** Checks what was asked for. A bare subscription means what it always did: this match's wickets. */
async function preferencesFrom(body, matchId) {
  const { events = ['wicket'], teams = [], followMatch = true, quiet = null, lang = 'en' } = body;
  if (!Array.isArray(events) || !events.length || !events.every((e) => EVENTS.includes(e))) {
    fail('Choose at least one kind of alert');
  }
  if (!Array.isArray(teams) || !teams.every(Number.isInteger) || teams.length > 50) fail('Unknown team');
  if (teams.length) {
    const { rows: [{ n }] } = await query('SELECT count(*)::int AS n FROM teams WHERE id = ANY($1)', [teams]);
    if (n !== new Set(teams).size) fail('Unknown team');
  }
  if (quiet) {
    const minute = (v) => Number.isInteger(v) && v >= 0 && v < 1440;
    // Postgres does the arithmetic when sending, so it must be a zone Postgres knows.
    const zone = typeof quiet.tz === 'string'
      && (await query('SELECT 1 FROM pg_timezone_names WHERE name = $1', [quiet.tz])).rows.length > 0;
    if (!minute(quiet.from) || !minute(quiet.to) || !zone) fail('Quiet hours need a start, an end and a time zone');
  }
  return {
    match: followMatch ? matchId : null, events: [...new Set(events)], teams: [...new Set(teams)],
    from: quiet?.from ?? null, to: quiet?.to ?? null, tz: quiet?.tz ?? null, lang: lang === 'hi' ? 'hi' : 'en',
  };
}

export async function subscribe(matchId, sub, userId = null) {
  if (!validSubscription(sub)) throw new HttpError(400, 'Invalid push subscription');
  const p = await preferencesFrom(sub, matchId);
  const { rowCount } = await query(
    `INSERT INTO push_subscriptions (endpoint, match_id, data, user_id, events, teams, quiet_from, quiet_to, tz, lang)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (endpoint) DO UPDATE SET data = EXCLUDED.data,
       -- Unticked on a match other than the one followed: keep following that one.
       match_id = CASE WHEN EXCLUDED.match_id IS NULL AND push_subscriptions.match_id <> $11
                       THEN push_subscriptions.match_id ELSE EXCLUDED.match_id END,
       user_id = COALESCE(EXCLUDED.user_id, push_subscriptions.user_id), events = EXCLUDED.events,
       teams = EXCLUDED.teams, quiet_from = EXCLUDED.quiet_from, quiet_to = EXCLUDED.quiet_to,
       tz = EXCLUDED.tz, lang = EXCLUDED.lang
     WHERE push_subscriptions.data->'keys'->>'auth' = EXCLUDED.data->'keys'->>'auth'`,
    [sub.endpoint, p.match, { endpoint: sub.endpoint, keys: sub.keys }, userId, p.events, p.teams, p.from, p.to, p.tz, p.lang, matchId],
  );
  if (!rowCount) throw new HttpError(403, NOT_YOURS);
}

/** The saved choices, for the browser that holds the subscription. Null if there is none. */
export async function preferences(matchId, sub) {
  if (typeof sub?.endpoint !== 'string' || typeof sub.keys?.auth !== 'string') {
    throw new HttpError(400, 'Invalid push subscription');
  }
  const { rows: [row] } = await query(
    `SELECT data->'keys'->>'auth' AS auth, match_id, events, teams, quiet_from, quiet_to, tz, lang
       FROM push_subscriptions WHERE endpoint = $1`, [sub.endpoint]);
  if (!row) return null;
  if (row.auth !== sub.keys.auth) throw new HttpError(403, NOT_YOURS);
  return {
    events: row.events, teams: row.teams, followMatch: row.match_id === matchId, lang: row.lang,
    quiet: row.quiet_from === null ? null : { from: row.quiet_from, to: row.quiet_to, tz: row.tz },
  };
}

export async function unsubscribe(sub) {
  if (typeof sub?.endpoint !== 'string' || typeof sub.keys?.auth !== 'string') {
    throw new HttpError(400, 'Invalid push subscription');
  }
  const { rowCount } = await query(
    `DELETE FROM push_subscriptions WHERE endpoint = $1 AND data->'keys'->>'auth' = $2`, [sub.endpoint, sub.keys.auth]);
  if (rowCount) return;
  const { rowCount: exists } = await query('SELECT 1 FROM push_subscriptions WHERE endpoint = $1', [sub.endpoint]);
  if (exists) throw new HttpError(403, NOT_YOURS);
}

/** One notification to one browser. */
export const sendPush = (subscription, payload) => webpush.sendNotification(subscription, payload, { TTL: 120, timeout: 5000 });
