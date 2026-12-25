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

export const meRoutes = Router();
meRoutes.use(requireAuth);

meRoutes.patch('/', async (req, res) => {
  const name = displayName(req.body?.name);
  await query('UPDATE users SET name = $2 WHERE id = $1', [req.user.id, name]);
  await changed({ userId: req.user.id });
  res.json({ user: publicUser({ ...req.user, name }) });
});

meRoutes.get('/predictions', async (req, res) => {
  const { rows } = await query(
    `SELECT p.match_id AS "matchId", m.name AS "matchName", p.run, p.innings, p.over, p.bucket, p.status, p.points,
            p.actual, p.created_at AS "createdAt"
       FROM predictions p JOIN matches m ON m.id = p.match_id WHERE p.user_id = $1 ORDER BY p.id DESC LIMIT 50`,
    [req.user.id]);
  res.json({ predictions: rows });
});

meRoutes.get('/stats', async (req, res) => {
  const { rows } = await query(
    `SELECT points FROM predictions WHERE user_id = $1 AND status = 'scored' ORDER BY scored_at, id`, [req.user.id]);
  res.json({ stats: statsFrom(rows), badges: BADGE_IDS });
});

meRoutes.get('/export', async (req, res) => {
  const rows = async (sql) => (await query(sql, [req.user.id])).rows;
  const [account] = await rows(
    `SELECT id, email, name, role, created_at AS "createdAt", email_verified_at AS "emailVerifiedAt",
            banned_until AS "bannedUntil" FROM users WHERE id = $1`);
  res.set('Content-Disposition', 'attachment; filename="krikbuzz-my-data.json"').json({
    exportedAt: new Date().toISOString(),
    account,
    predictions: await rows(
      `SELECT match_id AS "matchId", run, innings, over, bucket, status, points, actual, created_at AS "createdAt"
         FROM predictions WHERE user_id = $1 ORDER BY id`),
    chat: await rows(
      `SELECT match_id AS "matchId", text, created_at AS "createdAt", removed_at AS "removedAt"
         FROM chat WHERE user_id = $1 ORDER BY id`),
    leagues: await rows(
      `SELECT l.name, l.owner_id = $1 AS owner, m.joined_at AS "joinedAt" FROM league_members m
         JOIN leagues l ON l.id = m.league_id WHERE m.user_id = $1 ORDER BY m.joined_at`),
    alerts: await rows(
      `SELECT match_id AS "matchId", endpoint FROM push_subscriptions WHERE user_id = $1`),
    sessions: await rows(
      `SELECT created_at AS "createdAt", last_used_at AS "lastUsedAt", expires_at AS "expiresAt",
              revoked_at AS "endedAt", user_agent AS "browser"
         FROM sessions WHERE user_id = $1 ORDER BY created_at`),
  });
});

meRoutes.delete('/', async (req, res) => {
  await confirmPassword(req.user.id, req.body?.password);
  const { id } = req.user;
  const { messages, matches } = await transaction(async (client) => {
    if (req.user.role === 'admin') {
      // Locked, so two admins cannot both leave at once.
      const { rowCount } = await client.query(`SELECT id FROM users WHERE role = 'admin' FOR UPDATE`);
      if (rowCount < 2) throw new HttpError(409, 'The only admin account cannot be deleted');
    }
    // Locking the row first stops anything new being written against it meanwhile.
    await client.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [id]);
    await leaveAllLeagues(client, id);
    const chat = await client.query('DELETE FROM chat WHERE user_id = $1 RETURNING id, match_id', [id]);
    const predictions = await client.query('DELETE FROM predictions WHERE user_id = $1 RETURNING match_id', [id]);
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
