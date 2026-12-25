import crypto from 'node:crypto';
import { promisify } from 'node:util';
import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { query } from './db/pool.js';
import { HttpError } from './http.js';
import { sessionUser, endUserSessions } from './core/sessions.js';
import { blocklisted } from './ai/moderation.js';
import { limit } from './limits.js';
import { log } from './log.js';

// Async scrypt runs on the libuv pool, so signups never stall ball delivery. Only a few run at
// once: the pool is small and shared, and a burst of signups must not take all of it.
const derive = promisify(crypto.scrypt);
let running = 0;
const waiting = [];

/** @param {[string, Buffer, number]} args password, salt, key length */
async function scrypt(...args) {
  if (running >= config.hashConcurrency) {
    if (waiting.length >= config.hashQueue) throw new HttpError(503, 'The server is busy, try again in a moment');
    await new Promise((resolve) => waiting.push(resolve)); // woken holding the finished one's place
  } else running++;
  try {
    return await derive(...args);
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 32);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

export async function verifyPassword(password, stored) {
  const [salt, key] = stored.split(':');
  const actual = await scrypt(password, Buffer.from(salt, 'hex'), 32);
  return crypto.timingSafeEqual(actual, Buffer.from(key, 'hex'));
}

export const publicUser = (u) => ({
  id: u.id, email: u.email, name: u.name, role: u.role,
  emailVerified: Boolean(u.emailVerified ?? u.email_verified_at),
});

export function newPassword(value) {
  if (typeof value !== 'string' || value.length < 6 || value.length > 200) {
    throw new HttpError(400, 'Password must be at least 6 characters');
  }
  return value;
}

export function displayName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 40) throw new HttpError(400, 'Name is required (up to 40 characters)');
  // The local rules only: asking the model for every signup would use up its daily allowance.
  if (blocklisted(name)) throw new HttpError(422, 'Please choose a different name');
  return name;
}

const confirmLimit = limit('confirm-password', config.limits.loginPerUser, 'Too many attempts, try again in a minute');

/** For actions that ask for the password again. 403, not 401: the session itself is fine. */
export async function confirmPassword(userId, password) {
  await confirmLimit(String(userId));
  const { rows: [row] } = await query('SELECT password_hash FROM users WHERE id = $1', [userId]);
  if (typeof password !== 'string' || !row || !(await verifyPassword(password, row.password_hash))) {
    throw new HttpError(403, 'That password is not right');
  }
}

// Checked against when the email is unknown, so that answer takes as long as any other. Made at
// start-up: made on demand, one "server is busy" would be remembered and repeated for ever.
const decoy = hashPassword(crypto.randomUUID());
export async function checkPassword(password, stored) {
  return verifyPassword(password, stored ?? (await decoy));
}

/** @returns {any} */
function claimsOf(req) {
  const [scheme, token] = (req.headers.authorization ?? '').split(' ');
  if (scheme !== 'Bearer' || !token) return null;
  try {
    return jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
  } catch {
    return false;
  }
}

export const bearerSession = (req) => claimsOf(req)?.sid ?? null;

/** For routes anyone may use: the caller's id if they are signed in, otherwise null. */
export async function signedInId(req) {
  const sessionId = bearerSession(req);
  const user = sessionId && await sessionUser(sessionId);
  return user && !user.banned ? user.id : null;
}

export async function requireAuth(req, _res, next) {
  const claims = claimsOf(req);
  if (claims === null) return next(new HttpError(401, 'Authentication required'));
  if (claims === false) return next(new HttpError(401, 'Invalid or expired token'));
  // The token only names a session. Who you are and what you may do come from the server.
  const user = claims.sid ? await sessionUser(claims.sid) : null;
  if (!user || String(user.id) !== claims.sub) return next(new HttpError(401, 'Your session has ended, please log in again'));
  if (user.banned) return next(new HttpError(403, 'This account is banned'));
  req.user = user;
  req.sessionId = claims.sid;
  return next();
}

/**
 * Creates the admin from env on first boot only. An existing account is never changed, so a
 * redeploy cannot undo a password change; `npm run admin:reset` is the deliberate way.
 */
export async function seedAdmin() {
  if (!config.adminEmail || !config.adminPassword) return;
  const { rows: [existing] } = await query('SELECT role FROM users WHERE email = $1', [config.adminEmail]);
  if (existing) {
    if (existing.role !== 'admin') {
      log.warn('ADMIN_EMAIL belongs to a non-admin account. Run "npm run admin:reset" to make it the admin.');
    }
    return;
  }
  await query(
    `INSERT INTO users (email, name, password_hash, role) VALUES ($1, 'Admin', $2, 'admin')
     ON CONFLICT (email) DO NOTHING`,
    [config.adminEmail, await hashPassword(config.adminPassword)],
  );
}

export async function resetAdmin(email, password) {
  const { rows: [user] } = await query(
    `INSERT INTO users (email, name, password_hash, role) VALUES ($1, 'Admin', $2, 'admin')
     ON CONFLICT (email) DO UPDATE SET role = 'admin', password_hash = EXCLUDED.password_hash
     RETURNING id`,
    [email, await hashPassword(password)],
  );
  await endUserSessions(user.id, 'password-reset');
}
