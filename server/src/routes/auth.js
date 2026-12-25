import { Router } from 'express';
import { query } from '../db/pool.js';
import { HttpError } from '../http.js';
import {
  hashPassword, checkPassword, publicUser, requireAuth, bearerSession, newPassword, displayName, confirmPassword,
} from '../auth.js';
import { mailAvailable, queueEmail, tokenIsGood, useToken } from '../core/mail.js';
import { limit, perAddress, limits } from '../limits.js';
import { clientIp } from '../client-ip.js';
import {
  accessToken, startSession, rotate, sessionUser, sessionOfToken, endSession, endUserSessions, changed,
} from '../core/sessions.js';
import { refreshCookie, setRefreshCookie, clearRefreshCookie, sameOrigin } from '../cookies.js';
import { log, safeError } from '../log.js';

export const authRoutes = Router();

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TRIES = 'Too many attempts, try again in a minute';
// By email and address together: guessing from one place cannot lock the owner out elsewhere.
const loginByUser = limit('login-user', limits.loginPerUser, TRIES);
const loginByAddress = perAddress('login-ip', limits.loginPerIp, TRIES);
const signupByAddress = perAddress('signup-ip', limits.signupPerIp, TRIES);
const mailByUser = limit('mail-user', limits.mailPerUser, TRIES);
const mailByAddress = perAddress('mail-ip', limits.mailPerIp, TRIES);

function needsMail(_req, _res, next) {
  next(mailAvailable() ? undefined : new HttpError(503, 'Email is not available on this server right now'));
}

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
  const name = displayName(req.body.name);
  // The role is never read from the request: everyone who signs up is a fan.
  const { rows } = await query(
    `INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3)
     ON CONFLICT (email) DO NOTHING RETURNING id, email, name, role`,
    [email, name, await hashPassword(password)],
  );
  if (!rows.length) throw new HttpError(409, 'That email is already registered');
  await queueEmail(rows[0].id, 'verify'); // nothing waits for it, and nothing is blocked without it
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

authRoutes.post('/verify', async (req, res) => {
  const userId = await useToken(req.body?.token, 'verify');
  if (!userId) throw new HttpError(400, 'That link is no longer valid');
  await query('UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()) WHERE id = $1', [userId]);
  await changed({ userId });
  res.json({ ok: true });
});

authRoutes.post('/resend', needsMail, mailByAddress, requireAuth, async (req, res) => {
  await mailByUser(`${req.user.id}|${clientIp(req)}`);
  if (!req.user.emailVerified) await queueEmail(req.user.id, 'verify');
  res.json({ ok: true });
});

authRoutes.post('/forgot', needsMail, mailByAddress, async (req, res) => {
  const { email } = credentials({ ...req.body, password: '-' });
  await mailByUser(`${email}|${clientIp(req)}`);
  // Answer before looking, so neither the reply nor its timing says whether the account exists.
  res.json({ ok: true });
  try {
    const { rows: [user] } = await query('SELECT id FROM users WHERE email = $1', [email]);
    if (user) await queueEmail(user.id, 'reset');
  } catch (err) {
    log.error('forgot password failed', safeError(err));
  }
});

authRoutes.post('/reset', mailByAddress, async (req, res) => {
  const password = newPassword(req.body?.password);
  const expired = new HttpError(400, 'That link is no longer valid, ask for a new one');
  // Looked at before hashing so a made-up token costs nothing, then spent atomically.
  if (!(await tokenIsGood(req.body?.token, 'reset'))) throw expired;
  const stored = await hashPassword(password);
  const userId = await useToken(req.body.token, 'reset');
  if (!userId) throw expired;
  // Using the link also proves the address is theirs.
  await query(
    'UPDATE users SET password_hash = $2, email_verified_at = COALESCE(email_verified_at, now()) WHERE id = $1',
    [userId, stored]);
  await endUserSessions(userId, 'password-reset');
  clearRefreshCookie(res);
  res.json({ ok: true });
});

authRoutes.post('/change-password', requireAuth, async (req, res) => {
  const password = newPassword(req.body?.newPassword);
  await confirmPassword(req.user.id, req.body?.currentPassword);
  await query('UPDATE users SET password_hash = $2 WHERE id = $1', [req.user.id, await hashPassword(password)]);
  await query(`DELETE FROM email_tokens WHERE user_id = $1 AND purpose = 'reset'`, [req.user.id]);
  await endUserSessions(req.user.id, 'password-change', { except: req.sessionId });
  res.json({ ok: true });
});
