// Chat messages and what can be done to them. Moderation of the words themselves is in ai/.
import { query, transaction } from '../db/pool.js';
import { HttpError } from '../http.js';
import { enqueue } from './jobs.js';

export const REACTIONS = ['like', 'love', 'laugh', 'wow', 'fire', 'clap'];
export const REPORT_REASONS = ['spam', 'abuse', 'other'];
export const STAFF = ['moderator', 'admin'];
const PAGE = 50;
const QUOTE = 80;

/**
 * A page of messages, oldest first. A removed message is left out, quotes of it too, and for
 * a signed-in viewer so is everything from people they have blocked.
 */
/** @param {any} matchId @param {{ before?: number | null, viewerId?: number | null }} [options] */
export async function chatPage(matchId, { before = null, viewerId = null } = {}) {
  const { rows } = await query(
    `SELECT c.id, c.user_id AS "userId", c.name, c.text, c.created_at AS "createdAt",
            CASE WHEN r.id IS NOT NULL AND r.removed_at IS NULL
                      AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE b.blocker_id = $3 AND b.blocked_id = r.user_id)
                 THEN jsonb_build_object('id', r.id, 'userId', r.user_id, 'name', r.name, 'text', left(r.text, ${QUOTE}))
            END AS "replyTo",
            COALESCE((SELECT jsonb_object_agg(y.reaction, y.n) FROM (
                        SELECT reaction, count(*)::int AS n FROM chat_reactions x WHERE x.message_id = c.id GROUP BY reaction) y),
                     '{}') AS reactions,
            ARRAY(SELECT reaction FROM chat_reactions x WHERE x.message_id = c.id AND x.user_id = $3) AS mine
       FROM chat c LEFT JOIN chat r ON r.id = c.reply_to
      WHERE c.match_id = $1 AND c.removed_at IS NULL AND ($2::int IS NULL OR c.id < $2)
        AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE b.blocker_id = $3 AND b.blocked_id = c.user_id)
      ORDER BY c.id DESC LIMIT ${PAGE + 1}`,
    [matchId, before, viewerId]);
  return { messages: rows.slice(0, PAGE).reverse(), more: rows.length > PAGE };
}

export const slowSecondsOf = async (matchId) =>
  (await query('SELECT slow_mode_seconds AS s FROM matches WHERE id = $1', [matchId])).rows[0]?.s ?? 0;

/**
 * Throws if this person may not post now. Read from the database, so a mute or slow mode set on
 * another instance applies at once. With `lock`, two posts at once cannot both get through.
 */
export async function assertCanPost(db, user, matchId, { lock = false } = {}) {
  const { rows: [row] } = await db.query(
    `SELECT (muted_until > now()) IS TRUE AS muted FROM users WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`, [user.id]);
  if (row?.muted) throw new HttpError(403, 'You are muted for now');
  if (STAFF.includes(user.role)) return;
  const { rows: [slow] } = await db.query(
    `SELECT m.slow_mode_seconds AS seconds,
            CEIL(EXTRACT(epoch FROM (SELECT max(created_at) FROM chat WHERE match_id = m.id AND user_id = $2)
                                    + make_interval(secs => m.slow_mode_seconds) - clock_timestamp()))::int AS wait
       FROM matches m WHERE m.id = $1`, [matchId, user.id]);
  if (slow?.seconds && slow.wait > 0) {
    throw new HttpError(429, `Slow mode is on: wait ${slow.wait} seconds`, { 'Retry-After': String(slow.wait) });
  }
}

export function addMessage({ matchId, user, text, replyTo, needsCheck }) {
  // One transaction: a posted message that still needs a check can't lose its job.
  return transaction(async (client) => {
    await assertCanPost(client, user, matchId, { lock: true });
    /** @type {any} */
    let quote = null;
    if (replyTo !== null) {
      const { rows: [parent] } = await client.query(
        `SELECT id, user_id AS "userId", name, left(text, ${QUOTE}) AS text FROM chat
          WHERE id = $1 AND match_id = $2 AND removed_at IS NULL`, [replyTo, matchId]);
      if (!parent) throw new HttpError(404, 'The message you are replying to is gone');
      quote = parent;
    }
    const { rows: [message] } = await client.query(
      `INSERT INTO chat (match_id, user_id, name, text, reply_to) VALUES ($1, $2, $3, $4, $5)
       RETURNING id, user_id AS "userId", name, text, created_at AS "createdAt"`,
      [matchId, user.id, user.name, text, quote?.id ?? null]);
    if (needsCheck) await enqueue('moderate', { id: message.id }, { db: client });
    return { ...message, replyTo: quote, reactions: {}, mine: [] };
  });
}

async function visible(matchId, messageId) {
  const { rowCount } = await query('SELECT 1 FROM chat WHERE id = $1 AND match_id = $2 AND removed_at IS NULL', [messageId, matchId]);
  if (!rowCount) throw new HttpError(404, 'Message not found');
}

/** Returns the message's reaction counts after the change. */
export async function react(matchId, messageId, user, reaction, on) {
  if (!REACTIONS.includes(reaction)) throw new HttpError(400, 'Unknown reaction');
  const { rows: [row] } = await query('SELECT (muted_until > now()) IS TRUE AS muted FROM users WHERE id = $1', [user.id]);
  if (row?.muted) throw new HttpError(403, 'You are muted for now');
  await visible(matchId, messageId);
  await query(on
    ? 'INSERT INTO chat_reactions (message_id, user_id, reaction) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING'
    : 'DELETE FROM chat_reactions WHERE message_id = $1 AND user_id = $2 AND reaction = $3',
  [messageId, user.id, reaction]);
  const { rows } = await query(
    'SELECT reaction, count(*)::int AS n FROM chat_reactions WHERE message_id = $1 GROUP BY reaction', [messageId]);
  return Object.fromEntries(rows.map((r) => [r.reaction, r.n]));
}

/** One report per fan per message; saying it again changes nothing. */
export async function report(matchId, messageId, userId, reason) {
  if (!REPORT_REASONS.includes(reason)) throw new HttpError(400, 'Unknown reason');
  await visible(matchId, messageId);
  await query(
    'INSERT INTO chat_reports (message_id, reporter_id, reason) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
    [messageId, userId, reason]);
}

export const resolveReports = (messageId) =>
  query('UPDATE chat_reports SET resolved_at = now() WHERE message_id = $1 AND resolved_at IS NULL', [messageId]);
