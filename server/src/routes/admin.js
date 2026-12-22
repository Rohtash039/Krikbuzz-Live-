// Account administration. Moderators' one tool, removing a message, is with the chat routes.
import { Router } from 'express';
import { query, transaction } from '../db/pool.js';
import { HttpError } from '../http.js';
import { staffRoute } from '../staff.js';
import { changed } from '../core/sessions.js';

export const adminRoutes = Router();
const ROLES = ['fan', 'moderator', 'admin'];
const PAGE = 50;

/** A database id from the URL; anything else is simply not found. */
export function idFrom(value) {
  const id = Number(value);
  if (!Number.isInteger(id) || id < 1 || id > 2_147_483_647) throw new HttpError(404, 'Not found');
  return id;
}

const before = (req) => (req.query.before ? idFrom(req.query.before) : null);

staffRoute(adminRoutes, 'get', '/users', { action: 'users.list' }, async (req) => {
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  const { rows } = await query(
    `SELECT id, email, name, role, created_at AS "createdAt", email_verified_at IS NOT NULL AS "emailVerified",
            CASE WHEN banned_until > now() THEN banned_until::text END AS "bannedUntil"
       FROM users
      WHERE ($1 = '' OR position(lower($1) IN lower(email || ' ' || name)) > 0) AND ($2::int IS NULL OR id < $2)
      ORDER BY id DESC LIMIT ${PAGE}`,
    [search, before(req)]);
  return { body: { users: rows } };
});

staffRoute(adminRoutes, 'post', '/users/:userId/role', { action: 'user.role' }, async (req) => {
  const id = idFrom(req.params.userId);
  const role = req.body?.role;
  if (!ROLES.includes(role)) throw new HttpError(400, `role must be one of ${ROLES.join(', ')}`);
  const from = await transaction(async (client) => {
    // Always the admin rows first: two demotions at once then queue instead of both passing.
    const { rows: admins } = await client.query(`SELECT id FROM users WHERE role = 'admin' ORDER BY id FOR UPDATE`);
    const { rows: [user] } = await client.query('SELECT role FROM users WHERE id = $1 FOR UPDATE', [id]);
    if (!user) throw new HttpError(404, 'User not found');
    if (user.role === 'admin' && role !== 'admin' && admins.length < 2) {
      throw new HttpError(409, 'The only admin account cannot be removed');
    }
    await client.query('UPDATE users SET role = $2 WHERE id = $1', [id, role]);
    return user.role;
  });
  await changed({ userId: id });
  return { body: { ok: true }, target: `user:${id}`, detail: { from, to: role } };
});

staffRoute(adminRoutes, 'post', '/users/:userId/ban', { action: 'user.ban' }, async (req) => {
  const id = idFrom(req.params.userId);
  const hours = req.body?.hours ?? null; // none: until lifted
  if (hours !== null && !(Number.isInteger(hours) && hours > 0 && hours <= 87_600)) {
    throw new HttpError(400, 'hours must be a whole number from 1 to 87600');
  }
  const { rowCount } = await query(
    `UPDATE users SET banned_until = COALESCE(now() + make_interval(hours => $2), 'infinity')
      WHERE id = $1 AND role <> 'admin'`,
    [id, hours]);
  if (!rowCount) {
    const { rowCount: exists } = await query('SELECT 1 FROM users WHERE id = $1', [id]);
    throw exists ? new HttpError(409, 'An admin cannot be banned; change their role first')
      : new HttpError(404, 'User not found');
  }
  await changed({ userId: id });
  return { body: { ok: true }, target: `user:${id}`, detail: { hours } };
});

staffRoute(adminRoutes, 'delete', '/users/:userId/ban', { action: 'user.unban' }, async (req) => {
  const id = idFrom(req.params.userId);
  const { rowCount } = await query('UPDATE users SET banned_until = NULL WHERE id = $1', [id]);
  if (!rowCount) throw new HttpError(404, 'User not found');
  await changed({ userId: id });
  return { body: { ok: true }, target: `user:${id}` };
});

staffRoute(adminRoutes, 'get', '/audit', { action: 'audit.read' }, async (req) => {
  const { rows } = await query(
    `SELECT id::int, at, actor_id AS "actorId", actor_role AS "actorRole", action, target, detail
       FROM audit_log WHERE ($1::int IS NULL OR id < $1) ORDER BY id DESC LIMIT ${PAGE}`,
    [before(req)]);
  return { body: { entries: rows } };
});
