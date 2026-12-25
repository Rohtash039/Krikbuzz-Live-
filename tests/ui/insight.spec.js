import { statSync, readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { ADMIN } from '../helpers/server.js';

test.beforeAll(async ({ request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: ADMIN })).json();
  await request.post('/api/matches/demo/simulate', { headers: { authorization: `Bearer ${token}` }, data: { count: 36 } });
});

test('the estimate is labelled as one, and the stats show stands, bowling and moments', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  const card = page.getByRole('region', { name: 'Scoreboard' });
  await expect(card).toBeVisible();
  const { state } = await (await page.request.get('/api/matches/demo/scorecard')).json();
  if (!state.result) { // there is nothing to estimate once a match is decided
    await expect(card.getByText('Not a prediction.')).toBeVisible();
    await expect(card.getByRole('img', { name: /percent/ })).toBeVisible();
  }
  await page.getByRole('tab', { name: 'Stats' }).click();
  await expect(page.getByRole('heading', { name: 'Partnerships' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Bowlers: runs given' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Key moments' })).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/stats.png`, fullPage: true });
  expect(errors).toEqual([]);
});

test('the scorecard can be saved as a picture', async ({ page }) => {
  const blocked = [];
  page.on('console', (m) => m.type() === 'error' && /Content Security Policy/i.test(m.text()) && blocked.push(m.text()));
  await page.goto('/');
  await page.getByRole('tab', { name: 'Scorecard' }).click();
  await page.getByRole('button', { name: 'Image' }).click();
  const canvas = page.getByRole('img', { name: /^Scorecard:/ });
  await expect(canvas).toBeVisible();
  await expect.poll(() => canvas.evaluate((c) => c.width)).toBe(1080);
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download image' }).click(),
  ]);
  const path = await file.path();
  expect(readFileSync(path).subarray(1, 4).toString()).toBe('PNG');
  expect(statSync(path).size).toBeGreaterThan(20_000);
  if (process.env.SHOTS) await file.saveAs(`${process.env.SHOTS}/scorecard-image.png`);
  expect(blocked).toEqual([]);
});
