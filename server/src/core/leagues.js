// Private leagues: a named group joined by an invite code. Only members can see one.
import crypto from 'node:crypto';
import { query, transaction } from '../db/pool.js';
import { HttpError } from '../http.js';
import { blocklisted } from '../ai/moderation.js';

export const MAX_MEMBERS = 200;
export const MAX_LEAGUES = 10; // that one fan can be in
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I to misread

const newCode = () => Array.from(crypto.randomBytes(8), (b) => ALPHABET[b % ALPHABET.length]).join('');

const view = ({ id, name, code, ownerId, members }, userId) => ({ id, name, code, owner: ownerId === userId, members });

const SELECT = `SELECT l.id, l.name, l.code, l.owner_id AS "ownerId",
                       (SELECT count(*)::int FROM league_members x WHERE x.league_id = l.id) AS members
                  FROM leagues l`;

export async function leaguesOf(userId) {
  const { rows } = await query(
    `${SELECT} JOIN league_members m ON m.league_id = l.id WHERE m.user_id = $1 ORDER BY m.joined_at`, [userId]);
  return rows.map((row) => view(row, userId));
}

/** The league, if `userId` is in it. To anyone else it does not exist. */
export async function leagueFor(userId, id) {
  const { rows: [row] } = await query(
    `${SELECT} JOIN league_members m ON m.league_id = l.id WHERE l.id = $2 AND m.user_id = $1`, [userId, id]);
  if (!row) throw new HttpError(404, 'League not found');
  return view(row, userId);
}

async function roomFor(client, userId) {
  // The fan's row is the lock, so two requests at once cannot both slip under the limit.
  await client.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [userId]);
  const { rows: [{ n }] } = await client.query('SELECT count(*)::int AS n FROM league_members WHERE user_id = $1', [userId]);
  if (n >= MAX_LEAGUES) throw new HttpError(409, `You can be in ${MAX_LEAGUES} leagues at most`);
}

export async function createLeague(userId, rawName) {
  const name = typeof rawName === 'string' ? rawName.trim() : '';
  if (name.length < 3 || name.length > 40) throw new HttpError(400, 'A league name needs 3 to 40 characters');
  if (blocklisted(name)) throw new HttpError(422, 'Please choose a different name');
  const id = await transaction(async (client) => {
    await roomFor(client, userId);
    const { rows: [row] } = await client.query(
      'INSERT INTO leagues (name, code, owner_id) VALUES ($1, $2, $3) RETURNING id', [name, newCode(), userId]);
    await client.query('INSERT INTO league_members (league_id, user_id) VALUES ($1, $2)', [row.id, userId]);
    return row.id;
  });
  return leagueFor(userId, id);
}

export async function joinLeague(userId, rawCode) {
  const code = typeof rawCode === 'string' ? rawCode.trim().toUpperCase() : '';
  const id = await transaction(async (client) => {
    const { rows: [league] } = await client.query('SELECT id FROM leagues WHERE code = $1 FOR UPDATE', [code]);
    if (!league) throw new HttpError(404, 'That invite code is not valid');
    const { rows: members } = await client.query('SELECT user_id FROM league_members WHERE league_id = $1', [league.id]);
    if (members.some((m) => m.user_id === userId)) return league.id;
    if (members.length >= MAX_MEMBERS) throw new HttpError(409, 'That league is full');
    await roomFor(client, userId);
    await client.query('INSERT INTO league_members (league_id, user_id) VALUES ($1, $2)', [league.id, userId]);
    return league.id;
  });
  return leagueFor(userId, id);
}

/** After an owner goes, the longest-standing member takes over; an empty league is removed. */
async function passOn(client, leagueId) {
  const { rows: [next] } = await client.query(
    'SELECT user_id FROM league_members WHERE league_id = $1 ORDER BY joined_at, user_id LIMIT 1', [leagueId]);
  if (next) await client.query('UPDATE leagues SET owner_id = $2 WHERE id = $1', [leagueId, next.user_id]);
  else await client.query('DELETE FROM leagues WHERE id = $1', [leagueId]);
}

export async function removeMember(client, leagueId, userId) {
  await client.query('SELECT 1 FROM leagues WHERE id = $1 FOR UPDATE', [leagueId]);
  await client.query('DELETE FROM league_members WHERE league_id = $1 AND user_id = $2', [leagueId, userId]);
  const { rowCount } = await client.query('SELECT 1 FROM leagues WHERE id = $1 AND owner_id = $2', [leagueId, userId]);
  if (rowCount) await passOn(client, leagueId);
}

/** Before an account is deleted. */
export async function leaveAllLeagues(client, userId) {
  const { rows } = await client.query('SELECT league_id FROM league_members WHERE user_id = $1 ORDER BY league_id', [userId]);
  for (const { league_id: id } of rows) await removeMember(client, id, userId);
}
