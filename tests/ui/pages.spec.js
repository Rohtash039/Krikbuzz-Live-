import { test, expect } from '@playwright/test';
import { ADMIN } from '../helpers/server.js';

test.beforeAll(async ({ request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: ADMIN })).json();
  const { match } = await (await request.get('/api/matches/demo')).json();
  if (!match.lastSeq) {
    await request.post('/api/matches/demo/simulate', { headers: { authorization: `Bearer ${token}` }, data: { count: 8 } });
  }
});

const canonical = (page) => page.evaluate(() => new URL(document.querySelector('link[rel=canonical]').href).pathname);
const scoreboard = (page) => page.getByRole('region', { name: 'Scoreboard' });

test('match and list addresses survive back, refresh and being shared', async ({ page }) => {
  await page.goto('/');
  await expect(scoreboard(page)).toBeVisible();
  expect(await canonical(page)).toBe('/matches/demo');

  await page.getByRole('link', { name: 'Matches' }).click();
  await expect(page).toHaveURL(/\/matches$/);
  await expect(page.getByRole('heading', { name: 'Live now' })).toBeVisible();
  expect(await canonical(page)).toBe('/matches');

  await page.getByRole('region', { name: 'Live now' }).getByRole('link').first().click();
  await expect(page).toHaveURL(/\/matches\/demo$/);
  await expect(scoreboard(page)).toBeVisible();
  expect(await canonical(page)).toBe('/matches/demo');

  await page.reload();
  await expect(scoreboard(page)).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Live now' })).toBeVisible();
  await page.goForward();
  await expect(scoreboard(page)).toBeVisible();
});

test('the list has live, upcoming and results, each saying when there is nothing', async ({ page }) => {
  await page.goto('/matches');
  for (const name of ['Live now', 'Upcoming', 'Results']) await expect(page.getByRole('heading', { name })).toBeVisible();
  const results = page.getByRole('region', { name: 'Results' });
  await expect(results.getByRole('link').first().or(results.getByText('No results yet'))).toBeVisible();
  await expect(page.getByText(/Match \d+ of the demo/).first()).toBeVisible();
});

test('if the list cannot be loaded it says so, and tries again', async ({ page }) => {
  await page.route('**/api/matches', (route) => route.abort());
  await page.goto('/matches');
  await expect(page.getByText('We could not load the matches')).toBeVisible();
  await page.unroute('**/api/matches');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: 'Live now' })).toBeVisible();
});

test('on a phone the Matches button is in the header, full size, and nothing overflows', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/');
  const link = page.getByRole('banner').getByRole('link', { name: 'Matches' });
  const box = await link.boundingBox();
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  const login = await page.getByRole('banner').getByRole('button', { name: 'Log in' }).boundingBox();
  expect(login.x + login.width).toBeLessThanOrEqual(360);
  await expect(page.getByRole('tablist', { name: 'Sections' }).getByRole('tab')).toHaveCount(6);
});

test('sharing a match copies its own address', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.addInitScript(() => { delete Navigator.prototype.share; });
  await page.goto('/');
  await page.getByRole('button', { name: 'Share this match' }).click();
  await expect(page.getByText('Link copied')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/matches\/demo$/);
});

test('a match that has ended offers no alerts and no fan zone', async ({ page, request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: ADMIN })).json();
  const headers = { authorization: `Bearer ${token}` };
  const { teams } = await (await request.get('/api/teams')).json();
  const { id } = await (await request.post('/api/admin/matches', { headers, data: { teamAId: teams[0].id, teamBId: teams[1].id } })).json();
  await request.patch(`/api/admin/matches/${id}`, { headers, data: { action: 'abandon' } });
  await page.goto('/matches/demo');
  await expect(page.getByRole('button', { name: 'Wicket alerts' })).toBeVisible();
  await page.goto(`/matches/${id}`);
  await expect(page.getByRole('banner').getByText('Abandoned')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Wicket alerts' })).toHaveCount(0);
  await expect(page.getByRole('complementary', { name: 'Fan zone' })).toHaveCount(0);
});

test('an address that leads nowhere says so', async ({ page }) => {
  await page.goto('/matches/no-such-match');
  await expect(page.getByText('That match does not exist')).toBeVisible();
  await page.goto('/nowhere');
  await expect(page.getByText('Page not found')).toBeVisible();
});
