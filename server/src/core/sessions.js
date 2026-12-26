// Short-lived access tokens backed by server-side sessions, renewed by a rotating refresh
// token. Every request checks its session, so logout, bans and role changes reach it.
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { query, transaction } from '../db/pool.js';
import { publish } from '../realtime/bus.js';

const CACHE_MS = 25_000; // a change made by another instance applies within 30s
const GRACE = '10 seconds'; // two tabs, or a retry after a lost reply, may reuse a token
const cache = new Map(); // sessionId -> { user, expires }

setInterval(() => {
  for (const [id, entry] of cache) if (entry.expires < Date.now()) cache.delete(id);
}, 60_000).unref();

const hash = (token) => crypto.createHash('sha256').update(token).digest('hex');
const expiry = () => new Date(Date.now() + config.refreshDays * 86_400_000);

export const accessToken = (userId, sessionId) =>
  jwt.sign({ sub: String(userId), sid: sessionId }, config.jwtSecret,
    { algorithm: 'HS256', expiresIn: /** @type {any} */ (config.accessTokenTtl) });

async function issue(db, sessionId) {
  const token = crypto.randomBytes(32).toString('base64url');
  await db.query('INSERT INTO refresh_tokens (token_hash, session_id) VALUES ($1, $2)', [hash(token), sessionId]);
  return token;
}

export async function startSession(userId, userAgent) {
  const sessionId = crypto.randomUUID();
  await query(
    `DELETE FROM sessions WHERE user_id = $1 AND (expires_at < now() OR revoked_at < now() - interval '7 days')`,
    [userId]);
  await query('INSERT INTO sessions (id, user_id, expires_at, user_agent) VALUES ($1, $2, $3, $4)',
    [sessionId, userId, expiry(), String(userAgent ?? '').slice(0, 200)]);
  return { sessionId, refreshToken: await issue({ query }, sessionId) };
}

/** Exchanges a refresh token for the next one. Null if it is no good any more. */
export async function rotate(token) {
  const result = await transaction(async (client) => {
    const { rows: [row] } = await client.query(
      `SELECT t.session_id, t.used_at < now() - interval '${GRACE}' AS reused,
              s.revoked_at IS NOT NULL OR s.expires_at < now() AS ended
         FROM refresh_tokens t JOIN sessions s ON s.id = t.session_id
        WHERE t.token_hash = $1 FOR UPDATE OF t`,
      [hash(token)]);
    if (!row || row.ended) return null;
    if (row.reused) {
      // Someone else has a copy. Neither side can be trusted with this session.
      await client.query(`UPDATE sessions SET revoked_at = now(), revoked_reason = 'reuse' WHERE id = $1`, [row.session_id]);
      return { stolen: row.session_id };
    }
    await client.query('UPDATE refresh_tokens SET used_at = COALESCE(used_at, now()) WHERE token_hash = $1', [hash(token)]);
    await client.query('UPDATE sessions SET last_used_at = now(), expires_at = $2 WHERE id = $1', [row.session_id, expiry()]);
    return { sessionId: row.session_id, refreshToken: await issue(client, row.session_id) };
  });
  if (result?.stolen) {
    await changed({ sessionId: result.stolen });
    return null;
  }
  return result;
}

export async function sessionOfToken(token) {
  const { rows: [row] } = await query('SELECT session_id FROM refresh_tokens WHERE token_hash = $1', [hash(token)]);
  return row?.session_id ?? null;
}

/** The user behind a live session, or null. Cached briefly. */
export async function sessionUser(sessionId) {
  const hit = cache.get(sessionId);
  if (hit && hit.expires > Date.now()) return hit.user;
  const { rows: [user = null] } = await query(
    `SELECT u.id, u.email, u.name, u.role, (u.banned_until > now()) IS TRUE AS banned,
            u.email_verified_at IS NOT NULL AS "emailVerified",
            u.password_hash IS NOT NULL AS "hasPassword"
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id = $1 AND s.revoked_at IS NULL AND s.expires_at > now()`,
    [sessionId]);
  cache.set(sessionId, { user, expires: Date.now() + CACHE_MS });
  return user;
}

export function forget({ userId, sessionId }) {
  for (const [id, { user }] of cache) {
    if (id === sessionId || (userId && user?.id === userId)) cache.delete(id);
  }
}

/** Drops cached answers here and, through the bus, on every other instance. */
export async function changed(who) {
  forget(who);
  await publish({ type: 'auth_changed', ...who });
}

export async function endSession(sessionId, reason) {
  await query('UPDATE sessions SET revoked_at = now(), revoked_reason = $2 WHERE id = $1 AND revoked_at IS NULL',
    [sessionId, reason]);
  await changed({ sessionId });
}

/**
 * @param {number} userId
 * @param {string} reason
 * @param {{ except?: string | null }} [options] a session to leave signed in
 */
export async function endUserSessions(userId, reason, { except = null } = {}) {
  await query(
    `UPDATE sessions SET revoked_at = now(), revoked_reason = $2
      WHERE user_id = $1 AND revoked_at IS NULL AND id IS DISTINCT FROM $3`,
    [userId, reason, except]);
  await changed({ userId });
}
