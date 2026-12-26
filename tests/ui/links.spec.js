import { createHash, randomBytes } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { sql, urlFor } from '../helpers/db.js';
import { ADMIN } from '../helpers/server.js';
import { keptSignedIn } from './signed-in.js';

const db = urlFor('it_ui_test'); // the database tests/ui/server.js serves
let n = 0;

async function signup(request, name) {
  const account = { email: `link-${Date.now()}-${n++}@krik.dev`, password: 'secret123', name };
  const { user } = await (await request.post('/api/auth/signup', { data: account })).json();
  return { ...account, id: user.id };
}

/** A link like the emailed one, with a token this test knows. */
async function linkFor(userId, purpose) {
  // Signup queued its own verification email. Sending it replaces older links, so let it go first.
  await expect.poll(async () => (await sql(db, "SELECT count(*)::int AS n FROM jobs WHERE kind = 'email' AND (payload->>'userId')::int = $1", [userId]))[0].n).toBe(0);
  const token = randomBytes(32).toString('base64url');
  await sql(db, `DELETE FROM email_tokens WHERE user_id = $1 AND purpose = $2`, [userId, purpose]);
  await sql(db, `INSERT INTO email_tokens (token_hash, user_id, purpose, expires_at)
                 VALUES ($1, $2, $3, now() + interval '1 hour')`,
  [createHash('sha256').update(token).digest('hex'), userId, purpose]);
  return `/#${purpose}=${token}`;
}

test('opening a verification link confirms the email', async ({ page }) => {
  const account = await signup(await keptSignedIn(page), 'Vani');
  await page.goto(await linkFor(account.id, 'verify'));
  await expect(page.getByText('Email confirmed.')).toBeVisible();
  await page.getByRole('button', { name: 'Account: Vani' }).click();
  await page.getByRole('button', { name: 'Account settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Your account' });
  await expect(dialog.getByText(`${account.email} · confirmed`)).toBeVisible();
  await expect(dialog.getByRole('button', { name: /not confirmed/ })).toHaveCount(0);
});

test('a reset link sets a new password that then works', async ({ page, request }) => {
  const account = await signup(request, 'Ravi');
  await page.goto('/');
  await expect(page.getByRole('banner').getByRole('button', { name: 'Log in' })).toBeVisible();
  const link = await linkFor(account.id, 'reset');
  await page.evaluate((hash) => { location.hash = hash; }, link.slice(2)); // pasted into the open tab
  await page.getByLabel('New password', { exact: true }).fill('brand-new-pass');
  await page.getByRole('button', { name: 'Save password' }).click();
  await expect(page.getByText('Password changed. Log in with the new one.')).toBeVisible();
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password', { exact: true }).fill('brand-new-pass');
  await page.getByRole('dialog').locator('button[type=submit]').click();
  await expect(page.getByRole('button', { name: 'Account: Ravi' })).toBeVisible();
});

test('the console commands for bans and roles work from the admin tab', async ({ page, request }) => {
  const fan = await signup(request, 'Tara');
  await (await keptSignedIn(page)).post('/api/auth/login', { data: ADMIN });
  await page.goto('/');
  await expect(page.getByRole('button', { name: /^Account:/ })).toBeVisible();
  const out = await page.evaluate(async (email) => {
    var { token } = await (await fetch('/api/auth/refresh', { method: 'POST' })).json();
    var admin = (method, path, body) => fetch('/api/admin' + path, { method, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }).then((r) => r.json());
    var { users } = await admin('GET', '/users?q=' + email);
    const id = users[0].id;
    return [
      await admin('POST', '/users/' + id + '/role', { role: 'moderator' }),
      await admin('POST', '/users/' + id + '/ban', { hours: 1 }),
      await admin('DELETE', '/users/' + id + '/ban'),
      (await admin('GET', '/audit')).entries.slice(0, 3).map((e) => e.action),
    ];
  }, fan.email);
  expect(out).toEqual([{ ok: true }, { ok: true }, { ok: true }, ['user.unban', 'user.ban', 'user.role']]);
  await page.reload(); // the app's own session still works afterwards
  await expect(page.getByRole('button', { name: /^Account:/ })).toBeVisible();
});
