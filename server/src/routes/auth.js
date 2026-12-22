import { Router } from 'express';
import { query } from '../db/pool.js';
import { HttpError } from '../http.js';
import { hashPassword, verifyPassword, issueToken, publicUser, requireAuth } from '../auth.js';
import { limiter } from '../core/ratelimit.js';

export const authRoutes = Router();

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Keyed by email, not IP: many fans (and load tests) share one address.
const loginLimit = limiter('login', 10, 60_000);

function credentials(body = {}, minLength = 1) {
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const { password } = body;
  if (!EMAIL.test(email) || email.length > 200) throw new HttpError(400, 'A valid email is required');
  if (typeof password !== 'string' || password.length < minLength || password.length > 200) {
    throw new HttpError(400, minLength > 1 ? `Password must be at least ${minLength} characters` : 'Password is required');
  }
  return { email, password };
}

authRoutes.post('/signup', async (req, res) => {
  const { email, password } = credentials(req.body, 6);
  const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
  if (!name || name.length > 40) throw new HttpError(400, 'Name is required (up to 40 characters)');
  // The role is never read from the request: everyone who signs up is a fan.
  const { rows } = await query(
    `INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3)
     ON CONFLICT (email) DO NOTHING RETURNING id, email, name, role`,
    [email, name, await hashPassword(password)],
  );
  if (!rows.length) throw new HttpError(409, 'That email is already registered');
  res.json({ token: issueToken(rows[0]), user: publicUser(rows[0]) });
});

authRoutes.post('/login', async (req, res) => {
  const { email, password } = credentials(req.body);
  if (await loginLimit(email)) throw new HttpError(429, 'Too many attempts, try again in a minute');
  const { rows: [user] } = await query('SELECT * FROM users WHERE email = $1', [email]);
  if (!user || !(await verifyPassword(password, user.password_hash))) {
    throw new HttpError(401, 'Wrong email or password');
  }
  res.json({ token: issueToken(user), user: publicUser(user) });
});

authRoutes.get('/me', requireAuth, async (req, res) => {
  const { rows: [user] } = await query('SELECT id, email, name, role FROM users WHERE id = $1', [req.user.id]);
  if (!user) throw new HttpError(401, 'Account no longer exists');
  res.json({ user });
});
