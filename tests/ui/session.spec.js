import { test, expect } from '@playwright/test';

test('a login survives a reload without any token in storage, and logging out ends it', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('session', '{"token":"old"}'));
  await page.goto('/');
  await page.getByRole('banner').getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: 'Sign up' }).click();
  await page.getByLabel('Name').fill('Ravi');
  await page.getByLabel('Email').fill(`session-${Date.now()}@test.local`);
  await page.getByLabel('Password', { exact: true }).fill('secret123');
  await page.getByRole('button', { name: 'Create account' }).click();
  const account = page.getByRole('button', { name: 'Account: Ravi' });
  await expect(account).toBeVisible();

  await page.reload();
  await expect(account).toBeVisible();
  const stored = await page.evaluate(() => JSON.stringify(localStorage) + JSON.stringify(sessionStorage) + document.cookie);
  expect(stored).not.toMatch(/eyJ|krik_rt/);
  expect(await page.evaluate(() => localStorage.getItem('session'))).toBeNull();

  await account.click();
  await page.getByRole('button', { name: 'Log out', exact: true }).click();
  await expect(page.getByRole('banner').getByRole('button', { name: 'Log in' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('banner').getByRole('button', { name: 'Log in' })).toBeVisible();
  await expect(account).toHaveCount(0);
});
