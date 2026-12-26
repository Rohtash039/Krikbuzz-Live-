import { test, expect } from '@playwright/test';
import { ADMIN } from '../helpers/server.js';
import { keptSignedIn } from './signed-in.js';

const TABS = ['Live', 'Scorecard', 'Stats', 'Predict', 'Chat', 'Ask AI'];
let account;

test.beforeAll(async ({ request }) => {
  const login = await (await request.post('/api/auth/login', { data: ADMIN })).json();
  const simulate = (data) => request.post('/api/matches/demo/simulate', {
    headers: { authorization: `Bearer ${login.token}` }, data,
  });
  // An over of eight deliveries, three wides and five singles, as the one now on. Built here,
  // whatever other tests have bowled before.
  const innings = async () => (await (await request.get('/api/matches/demo/scorecard')).json()).state?.innings.at(-1);
  for (let attempt = 0; attempt < 5; attempt++) {
    const inn = await innings();
    if (inn?.thisOver.length === 8 && !inn.complete) break;
    const rest = inn && !inn.complete ? (6 - (inn.legalBalls % 6)) % 6 : 0;
    if (rest) await simulate({ runs: 0, count: rest });
    await simulate({ extraType: 'wide', count: 3 });
    await simulate({ runs: 1, count: 5 });
  }
  account = { email: `ui-${Date.now()}@test.local`, password: 'secret123', name: 'Meera' };
  await request.post('/api/auth/signup', { data: account });
});

test.beforeEach(async ({ page }) => {
  await (await keptSignedIn(page)).post('/api/auth/login', { data: account }); // sets the cookie for this page
  await page.goto('/');
  await page.locator('.teamrow').first().waitFor();
});

const onEveryTab = async (page, check) => {
  for (const name of TABS) {
    await page.getByRole('tab', { name, exact: true }).click();
    await page.waitForTimeout(150);
    await check(name);
  }
};

test('scrollbars follow the theme', async ({ page }) => {
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollbarColor)).not.toBe('auto');
});

test('the batter on strike is labelled for everyone to see', async ({ page }) => {
  const badge = page.locator('.crease li .strike');
  await expect(badge).toHaveCount(1);
  await expect(badge).toHaveText(/on strike/i);
  expect((await badge.boundingBox()).width).toBeGreaterThan(40);
});

test('every ball of a long over is on screen at 375px', async ({ page }) => {
  const balls = page.locator('.hero .thisover .chip:not(.chip-next)');
  await expect(balls).toHaveCount(8);
  const hero = await page.locator('.hero').boundingBox();
  for (const chip of await balls.all()) {
    const box = await chip.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(hero.x);
    expect(box.x + box.width).toBeLessThanOrEqual(hero.x + hero.width);
  }
  expect(await page.locator('.thisover .balls').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});

test('no visible text is smaller than 12px', async ({ page }) => {
  const small = new Set();
  await onEveryTab(page, async (tab) => {
    for (const found of await page.evaluate(() => [...document.querySelectorAll('body *')].flatMap((el) => {
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (!own || el.closest('.sr-only') || !el.getClientRects().length) return [];
      const size = parseFloat(getComputedStyle(el).fontSize);
      return size < 11.99 ? [`${el.tagName.toLowerCase()}.${el.getAttribute('class')} ${size}px`] : [];
    }))) small.add(`${tab}: ${found}`);
  });
  expect([...small]).toEqual([]);
});

test('every control is at least 44px to touch', async ({ page }) => {
  const small = new Set();
  await onEveryTab(page, async (tab) => {
    for (const found of await page.evaluate(() => [...document.querySelectorAll('button, a[href], input, summary, [role="tab"]')]
      .flatMap((el) => {
        const { width, height } = el.getBoundingClientRect();
        if (!width || el.classList.contains('skip') || el.closest('dialog:not([open])')) return [];
        return width < 43.5 || height < 43.5
          ? [`${el.tagName.toLowerCase()}.${el.className} "${el.textContent.trim().slice(0, 20)}" ${Math.round(width)}x${Math.round(height)}`]
          : [];
      }))) small.add(`${tab}: ${found}`);
  });
  expect([...small]).toEqual([]);
});

test('the prediction lock is described as a countdown', async ({ page }) => {
  await page.getByRole('tab', { name: 'Predict', exact: true }).click();
  await expect(page.locator('.lockin')).toHaveText(/^Locks (in \d+ balls?|on the next ball|at the first ball)$/);
});

test('the browser tab shows the live score', async ({ page }) => {
  await expect(page).toHaveTitle(/^[A-Z]{3} \d+\/\d+ \(\d+\.\d\) · Krikbuzz Live$/);
});

test('nothing scrolls sideways at 375px', async ({ page }) => {
  await onEveryTab(page, async () => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });
});
