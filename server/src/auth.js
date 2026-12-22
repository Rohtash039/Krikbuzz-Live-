import crypto from 'node:crypto';
import { promisify } from 'node:util';
import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { query } from './db/pool.js';
import { HttpError } from './http.js';

// Async scrypt runs on the libuv pool, so signups never stall ball delivery.
const scrypt = promisify(crypto.scrypt);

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

export const issueToken = (user) =>
  jwt.sign({ sub: String(user.id), role: user.role, name: user.name }, config.jwtSecret,
    { algorithm: 'HS256', expiresIn: '7d' });

export function requireAuth(req, _res, next) {
  const [scheme, token] = (req.headers.authorization ?? '').split(' ');
  if (scheme !== 'Bearer' || !token) return next(new HttpError(401, 'Authentication required'));
  try {
    const claims = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
    req.user = { id: Number(claims.sub), role: claims.role, name: claims.name };
    return next();
  } catch {
    return next(new HttpError(401, 'Invalid or expired token'));
  }
}

export const requireRole = (role) => (req, _res, next) =>
  next(req.user?.role === role ? undefined : new HttpError(403, 'You do not have permission to do that'));

export async function seedAdmin() {
  if (!config.adminEmail || !config.adminPassword) return;
  await query(
    `INSERT INTO users (email, name, password_hash, role) VALUES ($1, 'Admin', $2, 'admin')
     ON CONFLICT (email) DO UPDATE SET role = 'admin', password_hash = EXCLUDED.password_hash`,
    [config.adminEmail, await hashPassword(config.adminPassword)],
  );
}
