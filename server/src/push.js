// Web push for wickets. VAPID keys come from env, or are generated once and kept in the database.
import * as webpush from 'web-push';
import { config } from './config.js';
import { query } from './db/pool.js';
import { HttpError } from './http.js';

const MIN_GAP_MS = 60_000;
const HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|web\.push\.apple\.com)$/;
let publicKey = null;
const lastSent = new Map();

export const vapidPublicKey = () => publicKey;

export async function initPush() {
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

export async function subscribe(matchId, sub, userId = null) {
  if (!validSubscription(sub)) throw new HttpError(400, 'Invalid push subscription');
  const { rowCount } = await query(
    `INSERT INTO push_subscriptions (endpoint, match_id, data, user_id) VALUES ($1, $2, $3, $4)
     ON CONFLICT (endpoint) DO UPDATE SET match_id = EXCLUDED.match_id, data = EXCLUDED.data,
       user_id = COALESCE(EXCLUDED.user_id, push_subscriptions.user_id)
     WHERE push_subscriptions.data->'keys'->>'auth' = EXCLUDED.data->'keys'->>'auth'`,
    [sub.endpoint, matchId, { endpoint: sub.endpoint, keys: sub.keys }, userId],
  );
  if (!rowCount) throw new HttpError(403, NOT_YOURS);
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

// For the push service telling us a subscription no longer exists.
const forgetDead = (endpoint) => query('DELETE FROM push_subscriptions WHERE endpoint = $1', [endpoint]);

export async function notifyWicket(matchId, ball, inn) {
  if (Date.now() - (lastSent.get(matchId) ?? 0) < MIN_GAP_MS) return;
  lastSent.set(matchId, Date.now());
  const payload = JSON.stringify({
    title: `WICKET! ${ball.wicket.playerOut}`,
    body: `${inn.battingTeam} ${inn.runs}/${inn.wickets} (${inn.overs} ov)`,
    url: `/matches/${matchId}`, // where tapping it goes
  });
  const { rows } = await query('SELECT endpoint, data FROM push_subscriptions WHERE match_id = $1 LIMIT 1000', [matchId]);
  await Promise.allSettled(rows.map(async ({ endpoint, data }) => {
    try {
      await webpush.sendNotification(data, payload, { TTL: 120, timeout: 5000 });
    } catch (err) {
      if (err.statusCode === 404 || err.statusCode === 410) await forgetDead(endpoint);
    }
  }));
}
