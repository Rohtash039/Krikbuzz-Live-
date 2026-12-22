import crypto from 'node:crypto';
import { promisify } from 'node:util';
import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { query } from './db/pool.js';
import { HttpError } from './http.js';
import { sessionUser, endUserSessions } from './core/sessions.js';

// Async scrypt runs on the libuv pool, so signups never stall ball delivery. Only a few run at
// once: the pool is small and shared, and a burst of signups must not take all of it.
const derive = promisify(crypto.scrypt);
let running = 0;
const waiting = [];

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

export const publicUser = ({ id, email, name, role }) => ({ id, email, name, role });

// Checked against when the email is unknown, so that answer takes as long as any other. Made at
// start-up: made on demand, one "server is busy" would be remembered and repeated for ever.
const decoy = hashPassword(crypto.randomUUID());
export async function checkPassword(password, stored) {
  return verifyPassword(password, stored ?? (await decoy));
}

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

export const requireRole = (role) => (req, _res, next) =>
  next(req.user?.role === role ? undefined : new HttpError(403, 'You do not have permission to do that'));

/**
 * Creates the admin from env on first boot only. An existing account is never changed, so a
 * redeploy cannot undo a password change; `npm run admin:reset` is the deliberate way.
 */
export async function seedAdmin() {
  if (!config.adminEmail || !config.adminPassword) return;
  const { rows: [existing] } = await query('SELECT role FROM users WHERE email = $1', [config.adminEmail]);
  if (existing) {
    if (existing.role !== 'admin') {
      console.warn('ADMIN_EMAIL belongs to a non-admin account. Run "npm run admin:reset" to make it the admin.');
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
