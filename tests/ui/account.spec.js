import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { keptSignedIn } from './signed-in.js';

const unique = () => `acct-${Date.now()}-${Math.floor(Math.random() * 1e6)}@krik.dev`;

async function signedIn(page, name) {
  const account = { email: unique(), password: 'secret123', name };
  await (await keptSignedIn(page)).post('/api/auth/signup', { data: account });
  await page.goto('/');
  await page.getByRole('button', { name: `Account: ${name}` }).click();
  await page.getByRole('button', { name: 'Account settings' }).click();
  return { account, dialog: page.getByRole('dialog', { name: 'Your account' }) };
}

test('rename, change password, download data and delete the account', async ({ page }) => {
  const problems = [];
  page.on('console', (m) => m.type() === 'error' && /Content Security Policy/i.test(m.text()) && problems.push(m.text()));
  const { dialog } = await signedIn(page, 'Meena');

  await dialog.getByLabel('Display name').fill('Meena R');
  await dialog.getByRole('button', { name: 'Save name' }).click();
  await expect(dialog.getByText('Name saved.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Account: Meena R', includeHidden: true })).toHaveCount(1);

  await dialog.getByLabel('Current password', { exact: true }).fill('not-it-at-all');
  await dialog.getByLabel('New password', { exact: true }).fill('brand-new-pass');
  await dialog.getByRole('button', { name: 'Change password' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('That password is not right');
  await dialog.getByLabel('Current password', { exact: true }).fill('secret123');
  await dialog.getByRole('button', { name: 'Change password' }).click();
  await expect(dialog.getByText(/Password changed/)).toBeVisible();

  const [file] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('button', { name: 'Download my data' }).click(),
  ]);
  expect(JSON.parse(readFileSync(await file.path(), 'utf8')).account.name).toBe('Meena R');

  await dialog.getByRole('button', { name: 'Delete account' }).click();
  await dialog.getByLabel('Password', { exact: true }).fill('brand-new-pass');
  await dialog.getByRole('button', { name: 'Delete my account for good' }).click();
  await expect(page.getByText('Your account and data have been deleted.')).toBeVisible();
  await expect(page.getByRole('banner').getByRole('button', { name: 'Log in' })).toBeVisible();
  expect(problems).toEqual([]);
});

test('forgot password: the dialog gives the same answer for any email', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('banner').getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: 'Forgot your password?' }).click();
  await page.getByLabel('Email').fill('nobody-at-all@krik.dev');
  await page.getByRole('button', { name: 'Send the link' }).click();
  await expect(page.getByText('If that email has an account, a link is on its way.')).toBeVisible();
});

test('a bad link in the address bar is taken out and explained', async ({ page }) => {
  await page.goto('/#verify=not-a-real-token');
  await expect(page.getByText('That link is no longer valid')).toBeVisible();
  expect(new URL(page.url()).hash).toBe('');

  await page.evaluate(() => { location.hash = 'reset=not-a-real-token'; }); // pasted into an open tab
  await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
  await page.getByLabel('New password', { exact: true }).fill('brand-new-pass');
  await page.getByRole('button', { name: 'Save password' }).click();
  await expect(page.getByRole('alert')).toHaveText(/no longer valid/);
});
