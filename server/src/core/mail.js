// Account email. Queued, so a slow or failing provider never holds up a request. A job holds
// only who and why: the token is made at send time and only its hash is stored.
// With no provider, development writes the link to the log and production sends nothing.
import crypto from 'node:crypto';
import { config } from '../config.js';
import { query } from '../db/pool.js';
import { meter } from '../ai/budget.js';
import { enqueue } from './jobs.js';
import { workOnce } from './worker.js';
import { log } from '../log.js';
import { BRAND } from '../../../shared/brand.js';

const HOURS = { verify: 48, reset: 1 };
// Addresses that can never receive mail; sending to them would only spend the quota.
const TEST_DOMAIN = /[@.](?:test|example|invalid|local|localhost)$|@example\.(?:com|net|org)$/i;
const MESSAGES = {
  verify: [`Confirm your ${BRAND.name} email`, 'Open this link to confirm your email address. It works for two days.'],
  reset: [`Reset your ${BRAND.name} password`, 'Open this link to choose a new password. It works for one hour.'],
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

// Reached only when the key is set.
async function sendWithBrevo(email, subject, text) {
  const res = await fetch(`${config.brevoApiUrl}/v3/smtp/email`, {
    method: 'POST',
    headers: { 'api-key': /** @type {string} */ (config.brevoApiKey), 'content-type': 'application/json' },
    body: JSON.stringify({
      sender: { name: BRAND.name, email: config.emailFrom },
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
      log.warn('email: the daily limit is reached, a message was not sent', { purpose });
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
    // Development only: the link is how you get the message. The fan is named by id, not address.
    log.info('email not sent (development)', { userId, link });
    return;
  }
  // No display name in the text: anyone can sign up with your address and choose the name.
  const [subject, intro] = MESSAGES[purpose];
  await sendWithBrevo(user.email, subject, `${intro}\n\n${link}\n\nIf you did not ask for this, ignore it.`);
}

export const deliverEmails = () => workOnce('email', (job) => deliver(job.payload), { batch: 10, each: true });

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
