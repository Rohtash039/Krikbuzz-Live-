// Account email. Queued, so a slow or failing provider never holds up a request. A job holds
// only who and why: the token is made at send time and only its hash is stored.
// With no provider, development writes the link to the log and production sends nothing.
import crypto from 'node:crypto';
import { config } from '../config.js';
import { query } from '../db/pool.js';
import { meter } from '../ai/budget.js';
import { claim, complete, enqueue, retry } from './jobs.js';

const HOURS = { verify: 48, reset: 1 };
// Addresses that can never receive mail; sending to them would only spend the quota.
const TEST_DOMAIN = /[@.](?:test|example|invalid|local|localhost)$|@example\.(?:com|net|org)$/i;
const MESSAGES = {
  verify: ['Confirm your Krikbuzz email', 'Open this link to confirm your email address. It works for two days.'],
  reset: ['Reset your Krikbuzz password', 'Open this link to choose a new password. It works for one hour.'],
};

const hash = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
// Never built from the request's Host header, which the caller controls.
const siteUrl = () => (config.appUrl ?? (config.production ? null : `http://localhost:${config.port}`))?.replace(/\/$/, '');

export function mailProvider() {
  if (!siteUrl()) return null;
  if (config.brevoApiKey && config.emailFrom) return 'brevo';
  return config.production ? null : 'log';
}
export const mailAvailable = () => mailProvider() !== null;

export async function queueEmail(userId, purpose) {
  if (mailAvailable()) await enqueue('email', { userId, purpose });
}

async function sendWithBrevo(email, subject, text) {
  const res = await fetch(`${config.brevoApiUrl}/v3/smtp/email`, {
    method: 'POST',
    headers: { 'api-key': config.brevoApiKey, 'content-type': 'application/json' },
    body: JSON.stringify({
      sender: { name: 'Krikbuzz', email: config.emailFrom },
      to: [{ email }],
      subject,
      textContent: text,
      htmlContent: `<p>${text.replace(/\n\n/g, '</p><p>')}</p>`,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`email provider answered ${res.status}`);
}

async function deliver({ userId, purpose }) {
  const { rows: [user] } = await query('SELECT email, email_verified_at FROM users WHERE id = $1', [userId]);
  if (!user || (purpose === 'verify' && user.email_verified_at)) return;
  const provider = mailProvider();
  if (provider === 'brevo') {
    if (TEST_DOMAIN.test(user.email)) return;
    // The last of the day's quota is kept for people who are locked out.
    const cap = config.emailDailyCap - (purpose === 'reset' ? 0 : config.emailResetReserve);
    if (!(await meter('email', cap).reserve())) {
      console.warn(`email: today's limit is reached, a ${purpose} message was not sent`);
      return;
    }
  }
  const token = crypto.randomBytes(32).toString('base64url');
  await query('DELETE FROM email_tokens WHERE user_id = $1 AND purpose = $2', [userId, purpose]); // newest link only
  await query(
    `INSERT INTO email_tokens (token_hash, user_id, purpose, expires_at)
     VALUES ($1, $2, $3, now() + make_interval(hours => $4))`,
    [hash(token), userId, purpose, HOURS[purpose]]);
  // After "#", so the token is never sent to the server in a URL or written to its logs.
  const link = `${siteUrl()}/#${purpose}=${token}`;
  if (provider === 'log') {
    console.log(`email (not sent, development) to ${user.email}: ${link}`);
    return;
  }
  // No display name in the text: anyone can sign up with your address and choose the name.
  const [subject, intro] = MESSAGES[purpose];
  await sendWithBrevo(user.email, subject, `${intro}\n\n${link}\n\nIf you did not ask for this, ignore it.`);
}

export async function deliverEmails() {
  for (const job of await claim('email', 10)) {
    try {
      await deliver(job.payload);
      await complete([job.id]);
    } catch (err) {
      console.error('email:', err.message);
      await retry([job.id], err.message);
    }
  }
}

const usable = 'token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now()';

export async function tokenIsGood(token, purpose) {
  const { rowCount } = await query(`SELECT 1 FROM email_tokens WHERE ${usable}`, [hash(token), purpose]);
  return rowCount === 1;
}

/** Spends a token. Returns the user it was for, or null; only one caller can win. */
export async function useToken(token, purpose) {
  const { rows: [row] } = await query(
    `UPDATE email_tokens SET used_at = now() WHERE ${usable} RETURNING user_id`, [hash(token), purpose]);
  return row?.user_id ?? null;
}
