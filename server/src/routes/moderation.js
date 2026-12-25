// The moderators' tools. Admins can use them too; every use is audited by staffRoute.
import { Router } from 'express';
import { query } from '../db/pool.js';
import { HttpError } from '../http.js';
import { staffRoute } from '../staff.js';
import { changed } from '../core/sessions.js';
import { publish } from '../realtime/bus.js';
import { ensureMatch } from '../core/store.js';
import { resolveReports, STAFF } from '../core/chat.js';
import { idFrom } from './admin.js';

export const moderationRoutes = Router();
const roles = ['moderator', 'admin'];
const MAX_MUTE_MINUTES = 7 * 24 * 60;
const MAX_BAN_HOURS = 7 * 24;

const within = (value, min, max, message) => {
  if (!Number.isInteger(value) || value < min || value > max) throw new HttpError(400, message);
  return value;
};

/** The person acted on. Staff are dealt with by admins, through roles. */
async function fanFrom(value) {
  const id = idFrom(value);
  const { rows: [user] } = await query(
    `SELECT role, banned_until::text AS banned,
            (banned_until > now() + make_interval(hours => $2)) IS TRUE AS "longBan"
       FROM users WHERE id = $1`, [id, MAX_BAN_HOURS]);
  if (!user) throw new HttpError(404, 'User not found');
  if (STAFF.includes(user.role)) throw new HttpError(403, 'Staff cannot be muted or banned here');
  return { id, ...user };
}

staffRoute(moderationRoutes, 'get', '/reports', { action: 'reports.list', roles }, async () => {
  const { rows } = await query(
    `SELECT c.id, c.match_id AS "matchId", c.user_id AS "userId", c.name, c.text, c.removed_at IS NOT NULL AS removed,
            u.role, (u.muted_until > now()) IS TRUE AS muted, (u.banned_until > now()) IS TRUE AS banned,
            count(*)::int AS count, array_agg(DISTINCT r.reason) AS reasons, min(r.created_at) AS "firstAt"
       FROM chat_reports r JOIN chat c ON c.id = r.message_id JOIN users u ON u.id = c.user_id
      WHERE r.resolved_at IS NULL
      GROUP BY c.id, u.id ORDER BY count DESC, "firstAt" LIMIT 50`);
  return {
    body: {
      reports: rows.map(({ id, matchId, userId, name, text, removed, role, muted, banned, ...rest }) => (
        { message: { id, matchId, userId, name, text, removed }, author: { id: userId, name, role, muted, banned }, ...rest })),
    },
  };
});

staffRoute(moderationRoutes, 'post', '/reports/:messageId/dismiss', { action: 'report.dismiss', roles }, async (req) => {
  const id = idFrom(req.params.messageId);
  const { rowCount } = await resolveReports(id);
  if (!rowCount) throw new HttpError(404, 'Message not found');
  return { body: { ok: true }, target: `message:${id}` };
});

staffRoute(moderationRoutes, 'post', '/users/:userId/mute', { action: 'user.mute', roles }, async (req) => {
  const { id } = await fanFrom(req.params.userId);
  const minutes = within(req.body?.minutes, 1, MAX_MUTE_MINUTES, `minutes must be from 1 to ${MAX_MUTE_MINUTES}`);
  await query('UPDATE users SET muted_until = now() + make_interval(mins => $2) WHERE id = $1', [id, minutes]);
  return { body: { ok: true }, target: `user:${id}`, detail: { minutes } };
});

staffRoute(moderationRoutes, 'delete', '/users/:userId/mute', { action: 'user.unmute', roles }, async (req) => {
  const { id } = await fanFrom(req.params.userId);
  await query('UPDATE users SET muted_until = NULL WHERE id = $1', [id]);
  return { body: { ok: true }, target: `user:${id}` };
});

staffRoute(moderationRoutes, 'post', '/users/:userId/ban', { action: 'user.ban', roles }, async (req) => {
  const { id, banned } = await fanFrom(req.params.userId);
  const hours = within(req.body?.hours, 1, MAX_BAN_HOURS, `hours must be from 1 to ${MAX_BAN_HOURS}`);
  // Never shortens a longer ban that is already there.
  if (banned !== 'infinity') {
    await query(
      'UPDATE users SET banned_until = GREATEST(COALESCE(banned_until, now()), now() + make_interval(hours => $2)) WHERE id = $1',
      [id, hours]);
  }
  await changed({ userId: id });
  return { body: { ok: true }, target: `user:${id}`, detail: { hours } };
});

staffRoute(moderationRoutes, 'delete', '/users/:userId/ban', { action: 'user.unban', roles }, async (req) => {
  const { id, longBan } = await fanFrom(req.params.userId);
  if (longBan) throw new HttpError(403, 'Only an admin can lift a ban that long');
  await query('UPDATE users SET banned_until = NULL WHERE id = $1', [id]);
  await changed({ userId: id });
  return { body: { ok: true }, target: `user:${id}` };
});

staffRoute(moderationRoutes, 'put', '/matches/:matchId/slow', { action: 'chat.slow', roles }, async (req) => {
  const match = await ensureMatch(req.params.matchId);
  if (!match) throw new HttpError(404, 'Match not found');
  const seconds = within(req.body?.seconds, 0, 300, 'seconds must be from 0 to 300');
  await query('UPDATE matches SET slow_mode_seconds = $2 WHERE id = $1', [match.id, seconds]);
  await publish({ type: 'chat_settings', matchId: match.id, slowSeconds: seconds });
  return { body: { ok: true }, target: `match:${match.id}`, detail: { seconds } };
});
