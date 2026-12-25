// Account administration. Moderators' one tool, removing a message, is with the chat routes.
import { usageToday } from '../ai/budget.js';
import { circuitStates } from '../ai/llm.js';
import { config } from '../config.js';
import crypto from 'node:crypto';
import { Router } from 'express';
import { query, transaction } from '../db/pool.js';
import { HttpError } from '../http.js';
import { staffRoute } from '../staff.js';
import { changed } from '../core/sessions.js';
import { reload } from '../core/store.js';
import { publish } from '../realtime/bus.js';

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

const text = (value, max, what) => {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed || trimmed.length > max) throw new HttpError(400, `${what} is required (up to ${max} characters)`);
  return trimmed;
};

/** A darker shade of a team's colour, for backgrounds. */
const darken = (hex) => `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.45).toString(16).padStart(2, '0')).join('')}`;

async function insertOnce(sql, params, clash) {
  const { rows } = await query(`${sql} ON CONFLICT DO NOTHING RETURNING id`, params);
  if (!rows.length) throw new HttpError(409, clash);
  return rows[0].id;
}

staffRoute(adminRoutes, 'post', '/teams', { action: 'team.create' }, async (req) => {
  const name = text(req.body?.name, 40, 'name');
  const code = text(req.body?.code, 4, 'code').toUpperCase();
  const color = req.body?.color;
  if (!/^#[0-9a-f]{6}$/i.test(color ?? '')) throw new HttpError(400, 'color must look like #1a2b3c');
  const id = await insertOnce('INSERT INTO teams (name, code, color, deep) VALUES ($1, $2, $3, $4)',
    [name, code, color, darken(color)], 'That team already exists');
  return { body: { id }, target: `team:${id}` };
});

staffRoute(adminRoutes, 'post', '/players', { action: 'player.create' }, async (req) => {
  const teamId = idFrom(req.body?.teamId);
  const name = text(req.body?.name, 40, 'name');
  if (!(await query('SELECT 1 FROM teams WHERE id = $1', [teamId])).rowCount) throw new HttpError(404, 'Team not found');
  const id = await insertOnce(
    `INSERT INTO players (team_id, name, position)
     SELECT $1, $2, COALESCE(max(position), 0) + 1 FROM players WHERE team_id = $1`,
    [teamId, name], 'That player is already in the squad');
  return { body: { id }, target: `player:${id}` };
});

staffRoute(adminRoutes, 'post', '/tournaments', { action: 'tournament.create' }, async (req) => {
  const name = text(req.body?.name, 60, 'name');
  if ((await query('SELECT 1 FROM tournaments WHERE name = $1', [name])).rowCount) {
    throw new HttpError(409, 'That tournament already exists');
  }
  const { rows: [{ id }] } = await query('INSERT INTO tournaments (name) VALUES ($1) RETURNING id', [name]);
  return { body: { id }, target: `tournament:${id}` };
});

staffRoute(adminRoutes, 'post', '/matches', { action: 'match.create' }, async (req) => {
  const { teamAId, teamBId, source = 'manual', maxOvers = 20, venue = null, startsAt = null, tournamentId = null } = req.body ?? {};
  if (!['manual', 'provider', 'simulator'].includes(source)) throw new HttpError(400, 'Unknown source');
  if (!Number.isInteger(maxOvers) || maxOvers < 1 || maxOvers > 50) throw new HttpError(400, 'maxOvers must be 1 to 50');
  if (startsAt !== null && Number.isNaN(Date.parse(startsAt))) throw new HttpError(400, 'startsAt is not a date');
  const ids = [idFrom(teamAId), idFrom(teamBId)];
  if (ids[0] === ids[1]) throw new HttpError(400, 'A team cannot play itself');
  const { rows } = await query('SELECT id, name, code FROM teams WHERE id = ANY($1)', [ids]);
  const [a, b] = ids.map((id) => rows.find((t) => t.id === id));
  if (!a || !b) throw new HttpError(404, 'Team not found');
  if (tournamentId !== null && !(await query('SELECT 1 FROM tournaments WHERE id = $1', [idFrom(tournamentId)])).rowCount) {
    throw new HttpError(404, 'Tournament not found');
  }
  const id = `${a.code}-${b.code}-${crypto.randomBytes(3).toString('hex')}`.toLowerCase();
  await query(
    `INSERT INTO matches (id, name, source, status, team_a_id, team_b_id, venue, max_overs, starts_at, tournament_id)
     VALUES ($1, $2, $3, 'scheduled', $4, $5, $6, $7, $8, $9)`,
    [id, `${a.name} vs ${b.name}`, source, a.id, b.id, venue && text(venue, 80, 'venue'), maxOvers, startsAt, tournamentId]);
  await publish({ type: 'match_changed', matchId: id });
  return { body: { id }, target: `match:${id}` };
});

const XI = 11;

/** Toss and teams: the side given as `battingFirst` becomes the first team. */
async function startMatch(client, match, { xiA, xiB, battingFirst }) {
  const picks = [[match.team_a_id, xiA], [match.team_b_id, xiB]];
  for (const [teamId, xi] of picks) {
    if (!Array.isArray(xi) || xi.length !== XI || new Set(xi).size !== XI) {
      throw new HttpError(400, `Each side needs ${XI} different players`);
    }
    const { rows } = await client.query('SELECT id, name FROM players WHERE team_id = $1 AND id = ANY($2)', [teamId, xi.map(idFrom)]);
    if (rows.length !== XI) throw new HttpError(400, 'A player chosen is not in that squad');
    const names = xi.map((id) => rows.find((r) => r.id === id).name);
    await client.query(
      `INSERT INTO match_players (match_id, team_id, player_id, name, position)
       SELECT $1, $2, p.id, p.name, p.position FROM unnest($3::int[], $4::text[]) WITH ORDINALITY AS p(id, name, position)`,
      [match.id, teamId, xi, names]).catch((err) => {
      throw err.code === '23505' ? new HttpError(400, 'Two players in the match have the same name') : err;
    });
  }
  const first = battingFirst ?? match.team_a_id;
  if (![match.team_a_id, match.team_b_id].includes(first)) throw new HttpError(400, 'battingFirst must be one of the two teams');
  const second = first === match.team_a_id ? match.team_b_id : match.team_a_id;
  await client.query(`UPDATE matches SET status = 'live', team_a_id = $2, team_b_id = $3 WHERE id = $1`, [match.id, first, second]);
}

staffRoute(adminRoutes, 'patch', '/matches/:matchId', { action: 'match.start' }, async (req) => {
  const id = req.params.matchId;
  const { action } = req.body ?? {};
  if (!['start', 'abandon'].includes(action)) throw new HttpError(400, 'action must be "start" or "abandon"');
  await transaction(async (client) => {
    const { rows: [match] } = await client.query(
      'SELECT id, status, team_a_id, team_b_id FROM matches WHERE id = $1 AND channel_id IS NULL FOR UPDATE', [id]);
    if (!match) throw new HttpError(404, 'Match not found');
    if (match.status !== 'scheduled') throw new HttpError(409, 'That match has already started');
    if (action === 'start') return startMatch(client, match, req.body);
    // Called off before the toss. A match under way is abandoned by its scorer instead.
    await client.query(
      `UPDATE matches SET status = 'abandoned', result = 'Match abandoned', completed_at = now() WHERE id = $1`, [match.id]);
  });
  await reload(id);
  await publish({ type: 'match_changed', matchId: id });
  return { body: { ok: true }, target: `match:${id}`, detail: { action } };
});

// The job queue. Payloads are not shown: they can name a user or a browser's address.
staffRoute(adminRoutes, 'get', '/jobs', { action: 'jobs.list' }, async () => {
  const { rows: queue } = await query(
    `SELECT kind, status, count(*)::int AS count, min(created_at) AS oldest
       FROM jobs GROUP BY kind, status ORDER BY kind, status`);
  const { rows: dead } = await query(
    `SELECT id::int, kind, attempts, last_error AS error, created_at AS "createdAt"
       FROM jobs WHERE status = 'failed' ORDER BY jobs.id DESC LIMIT 100`);
  return { body: { queue, dead } };
});

async function deadJob(sql, req) {
  const id = idFrom(req.params.jobId);
  const { rowCount } = await query(sql, [id]);
  if (!rowCount) throw new HttpError(404, 'Not found');
  return { body: { ok: true }, target: `job:${id}` };
}

staffRoute(adminRoutes, 'post', '/jobs/:jobId/retry', { action: 'job.retry' }, (req) => deadJob(
  `UPDATE jobs SET status = 'queued', attempts = 0, run_at = now() WHERE id = $1 AND status = 'failed'`, req));

staffRoute(adminRoutes, 'delete', '/jobs/:jobId', { action: 'job.discard' }, (req) => deadJob(
  `DELETE FROM jobs WHERE id = $1 AND status = 'failed'`, req));

// Breakers are this instance's own; with a separate worker, ask the worker.
staffRoute(adminRoutes, 'get', '/ai', { action: 'ai.usage' }, async () => ({
  body: { today: await usageToday(), caps: config.caps, breakers: circuitStates() },
}));

staffRoute(adminRoutes, 'get', '/audit', { action: 'audit.read' }, async (req) => {
  const { rows } = await query(
    `SELECT id::int, at, actor_id AS "actorId", actor_role AS "actorRole", action, target, detail
       FROM audit_log WHERE ($1::int IS NULL OR id < $1) ORDER BY audit_log.id DESC LIMIT ${PAGE}`,
    [before(req)]);
  return { body: { entries: rows } };
});
