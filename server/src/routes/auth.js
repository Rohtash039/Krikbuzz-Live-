import { Router } from 'express';
import { query } from '../db/pool.js';
import { HttpError } from '../http.js';
import { hashPassword, checkPassword, publicUser, requireAuth, bearerSession } from '../auth.js';
import { limit, perAddress, limits } from '../limits.js';
import { clientIp } from '../client-ip.js';
import { accessToken, startSession, rotate, sessionUser, sessionOfToken, endSession, endUserSessions } from '../core/sessions.js';
import { refreshCookie, setRefreshCookie, clearRefreshCookie, sameOrigin } from '../cookies.js';

export const authRoutes = Router();

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TRIES = 'Too many attempts, try again in a minute';
// By email and address together: guessing from one place cannot lock the owner out elsewhere.
const loginByUser = limit('login-user', limits.loginPerUser, TRIES);
const loginByAddress = perAddress('login-ip', limits.loginPerIp, TRIES);
const signupByAddress = perAddress('signup-ip', limits.signupPerIp, TRIES);

function credentials(body = {}, minLength = 1) {
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const { password } = body;
  if (!EMAIL.test(email) || email.length > 200) throw new HttpError(400, 'A valid email is required');
  if (typeof password !== 'string' || password.length < minLength || password.length > 200) {
    throw new HttpError(400, minLength > 1 ? `Password must be at least ${minLength} characters` : 'Password is required');
  }
  return { email, password };
}

/** A new session: the access token in the body, the refresh token in the cookie. */
async function signIn(req, res, user) {
  const { sessionId, refreshToken } = await startSession(user.id, req.headers['user-agent']);
  setRefreshCookie(res, refreshToken);
  res.json({ token: accessToken(user.id, sessionId), user: publicUser(user) });
}

authRoutes.post('/signup', signupByAddress, async (req, res) => {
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
  await signIn(req, res, rows[0]);
});

authRoutes.post('/login', loginByAddress, async (req, res) => {
  const { email, password } = credentials(req.body);
  await loginByUser(`${email}|${clientIp(req)}`);
  const { rows: [user] } = await query(
    'SELECT *, (banned_until > now()) IS TRUE AS banned FROM users WHERE email = $1', [email]);
  // The same work and the same answer whether or not the email exists.
  const matches = await checkPassword(password, user?.password_hash);
  if (!user || !matches) throw new HttpError(401, 'Wrong email or password');
  if (user.banned) throw new HttpError(403, 'This account is banned');
  await signIn(req, res, user);
});

/** Trades the cookie for a fresh access token. Visitors without one just get nulls. */
authRoutes.post('/refresh', async (req, res) => {
  const cookie = refreshCookie(req);
  if (!cookie) return res.json({ token: null, user: null });
  if (!sameOrigin(req)) throw new HttpError(403, 'Cross-site request refused');
  const next = await rotate(cookie);
  const user = next && await sessionUser(next.sessionId);
  if (!user || user.banned) {
    clearRefreshCookie(res);
    throw new HttpError(401, 'Your session has ended, please log in again');
  }
  setRefreshCookie(res, next.refreshToken);
  res.json({ token: accessToken(user.id, next.sessionId), user: publicUser(user) });
});

authRoutes.post('/logout', async (req, res) => {
  let sessionId = bearerSession(req);
  const cookie = refreshCookie(req);
  if (!sessionId && cookie) {
    if (!sameOrigin(req)) throw new HttpError(403, 'Cross-site request refused');
    sessionId = await sessionOfToken(cookie);
  }
  if (sessionId) await endSession(sessionId, 'logout');
  clearRefreshCookie(res);
  res.json({ ok: true });
});

authRoutes.post('/logout-all', requireAuth, async (req, res) => {
  await endUserSessions(req.user.id, 'logout-all');
  clearRefreshCookie(res);
  res.json({ ok: true });
});

authRoutes.get('/me', requireAuth, (req, res) => res.json({ user: publicUser(req.user) }));
