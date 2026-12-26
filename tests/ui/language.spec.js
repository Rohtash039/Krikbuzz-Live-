import { test, expect } from '@playwright/test';
import { ADMIN } from '../helpers/server.js';
import { everyPage } from './all-pages.js';
import { keptSignedIn } from './signed-in.js';

let pages;
test.beforeAll(async ({ request }) => {
  pages = await everyPage(request);
});

const ready = async (page, path) => {
  await page.goto(path);
  await expect(page.locator('main')).toBeVisible();
  await expect(page.locator('main .skeleton')).toHaveCount(0);
  await page.waitForTimeout(300);
};

/** Words on screen (and in labels) that neither came from a translation nor are marked as content. */
const untranslated = (page) => page.evaluate(() => {
  const found = new Set();
  const check = (value, element) => {
    if (element.closest('[translate="no"]')) return;
    let text = value;
    for (let before = ''; before !== text;) [before, text] = [text, text.replace(/⟦[^⟦⟧]*⟧/g, '')];
    if (/\p{L}{2,}/u.test(text)) found.add(text.trim());
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    // <noscript> is shown only when the app cannot run at all.
    if (!node.parentElement.closest('script, style, noscript')) check(node.textContent, node.parentElement);
  }
  for (const element of document.body.querySelectorAll('[aria-label], [placeholder], [title]')) {
    for (const name of ['aria-label', 'placeholder', 'title']) {
      if (element.hasAttribute(name)) check(element.getAttribute(name), element);
    }
  }
  return [...found];
});

test('no page shows interface text that is not translated', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem('lang', 'xx'));
  const problems = {};
  const note = async (where) => {
    const found = await untranslated(page);
    if (found.length) problems[where] = found;
  };
  // As a visitor, then as an admin, through every tab and dialog.
  await ready(page, '/');
  await note('visitor /');
  await page.getByRole('banner').getByRole('button', { name: /Log in/ }).click();
  await note('login dialog');
  await page.keyboard.press('Escape');
  await (await keptSignedIn(page)).post('/api/auth/login', { data: ADMIN });
  for (const path of pages) {
    await ready(page, path);
    await note(path);
  }
  await ready(page, '/');
  for (const tab of await page.getByRole('tab').all()) {
    await tab.click();
    await page.waitForTimeout(150);
    await note(`tab ${await tab.innerText()}`);
  }
  await page.getByRole('tab', { name: /Scorecard/ }).click();
  await page.getByRole('button', { name: /Image/ }).click();
  await note('image dialog');
  await page.keyboard.press('Escape');
  await page.getByRole('banner').getByRole('button', { name: /Wicket alerts/ }).click();
  await expect(page.getByRole('dialog').locator('form')).toBeVisible();
  await page.getByRole('dialog').getByRole('checkbox').last().check(); // shows the quiet-hour times
  await note('alerts dialog');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /Account/ }).first().click();
  await note('menu');
  await page.locator('.menu button').filter({ hasText: /Account settings/ }).click();
  await note('account dialog');
  expect(problems).toEqual({});
});

test('Hindi: the switch works, is remembered, and every page fits a phone', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`));
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/');
  await page.getByRole('button', { name: 'भाषा हिन्दी में बदलें' }).click();
  await expect(page.getByRole('tab', { name: 'स्कोरकार्ड' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.lang)).toBe('hi');
  await page.reload();
  await expect(page.getByRole('tab', { name: 'स्कोरकार्ड' })).toBeVisible();
  await (await keptSignedIn(page)).post('/api/auth/login', { data: ADMIN });
  for (const path of pages) {
    await ready(page, path);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, path).toBeLessThanOrEqual(0);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/hi${path.replace(/\W+/g, '-')}.png` });
  }
  await ready(page, '/matches/demo-1');
  await expect(page.getByRole('region', { name: 'स्कोरबोर्ड' })).toContainText(/जीता|टाई/);
  await page.getByRole('button', { name: 'Switch language to English' }).click();
  await expect(page.getByRole('tab', { name: 'Scorecard' })).toBeVisible();
  expect(errors).toEqual([]);
});
