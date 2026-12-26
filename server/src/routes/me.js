// What a fan can do with their own account.
import { Router } from 'express';
import { query, transaction } from '../db/pool.js';
import { HttpError } from '../http.js';
import { requireAuth, publicUser, confirmPassword, displayName } from '../auth.js';
import { changed } from '../core/sessions.js';
import { publish } from '../realtime/bus.js';
import { clearRefreshCookie } from '../cookies.js';
import { statsFrom, BADGE_IDS } from '../core/stats.js';
import { leaveAllLeagues } from '../core/leagues.js';
import { lockBoards, forgetFan } from '../core/totals.js';
import { idFrom } from './admin.js';
import { check, Rename } from '../schemas.js';
import { SLUG } from '../../../shared/brand.js';

export const meRoutes = Router();
meRoutes.use(requireAuth);

meRoutes.patch('/', async (req, res) => {
  const name = displayName(check(Rename, req.body).name);
  await query('UPDATE users SET name = $2 WHERE id = $1', [req.user.id, name]);
  await changed({ userId: req.user.id });
  res.json({ user: publicUser({ ...req.user, name }) });
});

meRoutes.get('/predictions', async (req, res) => {
  const before = req.query.before ? idFrom(req.query.before) : null; // the id of the last one seen
  const { rows } = await query(
    `SELECT p.id, p.match_id AS "matchId", m.name AS "matchName", p.run, p.innings, p.over, p.bucket, p.status, p.points,
            p.actual, p.created_at AS "createdAt"
       FROM predictions p JOIN matches m ON m.id = p.match_id
      WHERE p.user_id = $1 AND ($2::int IS NULL OR p.id < $2) ORDER BY p.id DESC LIMIT 50`,
    [req.user.id, before]);
  res.json({ predictions: rows });
});

meRoutes.get('/stats', async (req, res) => {
  const { rows } = await query(
    `SELECT points FROM predictions WHERE user_id = $1 AND status = 'scored' ORDER BY scored_at, id`, [req.user.id]);
  res.json({ stats: statsFrom(rows), badges: BADGE_IDS });
});

meRoutes.get('/blocks', async (req, res) => {
  const { rows } = await query(
    `SELECT u.id AS "userId", u.name FROM user_blocks b JOIN users u ON u.id = b.blocked_id
      WHERE b.blocker_id = $1 ORDER BY b.created_at`, [req.user.id]);
  res.json({ blocked: rows });
});

meRoutes.post('/blocks', async (req, res) => {
  const userId = idFrom(req.body?.userId);
  if (userId === req.user.id) throw new HttpError(400, 'You cannot block yourself');
  const { rowCount } = await query(
    `INSERT INTO user_blocks (blocker_id, blocked_id) SELECT $1, id FROM users WHERE id = $2
     ON CONFLICT (blocker_id, blocked_id) DO UPDATE SET created_at = user_blocks.created_at`, [req.user.id, userId]);
  if (!rowCount) throw new HttpError(404, 'User not found');
  res.status(201).json({ ok: true });
});

meRoutes.delete('/blocks/:userId', async (req, res) => {
  await query('DELETE FROM user_blocks WHERE blocker_id = $1 AND blocked_id = $2', [req.user.id, idFrom(req.params.userId)]);
  res.json({ ok: true });
});

/** Your own message. Hidden, not destroyed, so a report on it can still be looked at. */
meRoutes.delete('/chat/:messageId', async (req, res) => {
  const { rows: [row] } = await query(
    `UPDATE chat SET removed_at = now(), removed_reason = 'author'
      WHERE id = $1 AND user_id = $2 AND removed_at IS NULL RETURNING id, match_id`, [idFrom(req.params.messageId), req.user.id]);
  if (!row) throw new HttpError(404, 'Message not found');
  await publish({ type: 'chat_removed', matchId: row.match_id, id: row.id });
  res.json({ ok: true });
});

meRoutes.get('/export', async (req, res) => {
  const rows = async (sql) => (await query(sql, [req.user.id])).rows;
  const [account] = await rows(
    `SELECT id, email, name, role, created_at AS "createdAt", email_verified_at AS "emailVerifiedAt",
            banned_until AS "bannedUntil",
            muted_until AS "mutedUntil" FROM users WHERE id = $1`);
  res.set('Content-Disposition', `attachment; filename="${SLUG}-my-data.json"`).json({
    exportedAt: new Date().toISOString(),
    account,
    predictions: await rows(
      `SELECT match_id AS "matchId", run, innings, over, bucket, status, points, actual, created_at AS "createdAt"
         FROM predictions WHERE user_id = $1 ORDER BY id`),
    chat: await rows(
      `SELECT match_id AS "matchId", text, created_at AS "createdAt", removed_at AS "removedAt"
         FROM chat WHERE user_id = $1 ORDER BY id`),
    reactions: await rows(
      'SELECT message_id AS "messageId", reaction FROM chat_reactions WHERE user_id = $1 ORDER BY message_id'),
    reports: await rows(
      'SELECT message_id AS "messageId", reason, created_at AS "createdAt" FROM chat_reports WHERE reporter_id = $1'),
    blocked: await rows(
      'SELECT u.name, b.created_at AS "createdAt" FROM user_blocks b JOIN users u ON u.id = b.blocked_id WHERE b.blocker_id = $1'),
    leagues: await rows(
      `SELECT l.name, l.owner_id = $1 AS owner, m.joined_at AS "joinedAt" FROM league_members m
         JOIN leagues l ON l.id = m.league_id WHERE m.user_id = $1 ORDER BY m.joined_at`),
    alerts: await rows(
      `SELECT match_id AS "matchId", endpoint, events, teams, quiet_from AS "quietFrom", quiet_to AS "quietTo", tz AS "timeZone", lang
         FROM push_subscriptions WHERE user_id = $1`),
    sessions: await rows(
      `SELECT created_at AS "createdAt", last_used_at AS "lastUsedAt", expires_at AS "expiresAt",
              revoked_at AS "endedAt", user_agent AS "browser"
         FROM sessions WHERE user_id = $1 ORDER BY created_at`),
  });
});

meRoutes.delete('/', async (req, res) => {
  if (req.user.hasPassword) {
    await confirmPassword(req.user.id, req.body?.password);
  } else if (String(req.body?.confirmEmail ?? '').trim().toLowerCase() !== req.user.email) {
    throw new HttpError(403, 'Type your email to confirm deletion');
  }
  const { id } = req.user;
  const { messages, matches } = await transaction(async (client) => {
    if (req.user.role === 'admin') {
      // Locked, so two admins cannot both leave at once.
      const { rowCount } = await client.query(`SELECT id FROM users WHERE role = 'admin' FOR UPDATE`);
      if (rowCount < 2) throw new HttpError(409, 'The only admin account cannot be deleted');
    }
    await lockBoards(client); // before touching predictions, as scoring does
    // Locking the row first stops anything new being written against it meanwhile.
    await client.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [id]);
    await leaveAllLeagues(client, id);
    const chat = await client.query('DELETE FROM chat WHERE user_id = $1 RETURNING id, match_id', [id]);
    const predictions = await client.query('DELETE FROM predictions WHERE user_id = $1 RETURNING match_id', [id]);
    await forgetFan(client, id);
    await client.query('DELETE FROM users WHERE id = $1', [id]); // sessions and links go with it
    return { messages: chat.rows, matches: new Set(predictions.rows.map((r) => r.match_id)) };
  });
  // Only once it is committed: open screens drop the messages and the leaderboard entry.
  await changed({ userId: id });
  for (const message of messages) await publish({ type: 'chat_removed', matchId: message.match_id, id: message.id });
  for (const matchId of matches) await publish({ type: 'scored', matchId });
  clearRefreshCookie(res);
  res.json({ ok: true });
});
