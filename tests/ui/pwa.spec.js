import { readFileSync, writeFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { ADMIN } from '../helpers/server.js';
import { keptSignedIn } from './signed-in.js';

const WORKER = 'client/dist-test/sw.js';

test.beforeAll(async ({ request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: ADMIN })).json();
  await request.post('/api/matches/demo/simulate', { headers: { authorization: `Bearer ${token}` }, data: { count: 3 } });
});

test('a new version waits to be asked for, then takes over', async ({ page }) => {
  const original = readFileSync(WORKER, 'utf8');
  try {
    await page.goto('/');
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload(); // now controlled by the first worker
    await expect(page.getByText('A new version is ready.')).toHaveCount(0);
    writeFileSync(WORKER, `${original}\n// newer ${Date.now()}\n`);
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    await expect(page.getByText('A new version is ready.')).toBeVisible();
    await page.evaluate(() => { window.beforeReload = true; });
    await page.getByRole('button', { name: 'Reload' }).click();
    await expect.poll(() => page.evaluate(() => window.beforeReload ?? false).catch(() => true)).toBe(false);
    await expect(page.getByRole('region', { name: 'Scoreboard' })).toBeVisible();
    await expect(page.getByText('A new version is ready.')).toHaveCount(0);
  } finally {
    writeFileSync(WORKER, original);
  }
});

test('offline, the page says when its data was last received', async ({ page, context }) => {
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Scoreboard' })).toBeVisible();
  await context.setOffline(true);
  await expect(page.getByText(/Last updated \d/)).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByText(/Last updated \d/)).toHaveCount(0);
});

test('installing is offered once, and can be put off', async ({ page }) => {
  await page.goto('/');
  const offer = () => page.evaluate(() => {
    const event = new Event('beforeinstallprompt', { cancelable: true });
    event.prompt = async () => { window.prompted = true; };
    dispatchEvent(event);
  });
  await expect(page.getByRole('region', { name: 'Scoreboard' })).toBeVisible();
  await offer();
  await page.getByRole('button', { name: 'Install' }).click();
  expect(await page.evaluate(() => window.prompted)).toBe(true);
  await offer();
  await page.getByRole('button', { name: 'Not now' }).click();
  await page.reload();
  await offer();
  await expect(page.getByRole('button', { name: 'Install' })).toHaveCount(0);
});

test('a page whose code cannot be fetched says so and offers a reload', async ({ browser }) => {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  await page.route(/\/assets\/AdminPage-.*\.js$/, (route) => route.fulfill({ status: 404, body: 'gone' }));
  await (await keptSignedIn(page)).post('/api/auth/login', { data: ADMIN });
  await page.goto('/admin');
  await expect(page.getByText('This page could not be loaded')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible();
  await context.close();
});

test('a dropped connection is retried even if the browser wrongly thinks it is offline', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'onLine', { get: () => false }));
  let connections = 0;
  await page.routeWebSocket(/\/ws/, (socket) => {
    connections++;
    const server = socket.connectToServer();
    if (connections === 1) setTimeout(() => { server.close(); socket.close(); }, 500);
  });
  await page.goto('/');
  await expect.poll(() => connections, { timeout: 8000 }).toBeGreaterThan(1);
});

test('the match list says it is old when it cannot be fetched, even after a reload', async ({ browser }) => {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  await page.goto('/matches');
  await expect(page.getByRole('heading', { name: 'Live now' })).toBeVisible();
  await page.route('**/api/matches', (route) => route.abort());
  await page.reload();
  await expect(page.getByText(/may be out of date.*Last updated \d/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Live now' })).toBeVisible();
  await context.close();
});
