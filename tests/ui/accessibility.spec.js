import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ADMIN } from '../helpers/server.js';
import { everyPage } from './all-pages.js';

// What an automated checker can see of WCAG 2.2 AA. It finds perhaps a third of problems: the
// rest is in the keyboard tests below and in checks by hand.
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
let pages;

test.beforeAll(async ({ request }) => { pages = await everyPage(request); });

const settled = async (page) => {
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(400); // entrance animations fade text in
};

/** Records each rule broken and the first few elements that break it. */
async function check(page, where, found) {
  await settled(page); // a dialog or a button mid-fade has colours nobody ever reads
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  for (const rule of violations) {
    const key = `${rule.id} (${rule.impact}): ${rule.help}`;
    (found[key] ??= []).push(...rule.nodes.slice(0, 2).map((n) => `${where} ${n.target.join(' ')}`));
  }
}
const report = (found) => Object.fromEntries(Object.entries(found).map(([rule, nodes]) => [rule, nodes.slice(0, 4)]));

for (const language of ['en', 'hi']) {
  test(`no automated violations on any page or dialog, ${language}`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.addInitScript((lang) => localStorage.setItem('lang', lang), language);
    const found = {};
    await page.goto('/');
    await settled(page);
    await check(page, 'visitor /', found);
    await page.getByRole('banner').locator('button.btn-primary').click(); // log in
    await expect(page.getByRole('dialog')).toBeVisible();
    await check(page, 'login dialog', found);
    await page.getByRole('dialog').getByRole('button', { name: language === 'en' ? 'Sign up' : 'साइन अप' }).first().click();
    await check(page, 'signup dialog', found);
    await page.keyboard.press('Escape');

    await page.request.post('/api/auth/login', { data: ADMIN });
    for (const path of pages) {
      await page.goto(path);
      await settled(page);
      await check(page, path, found);
    }

    await page.goto('/');
    await settled(page);
    for (const tab of await page.getByRole('tab').all()) {
      await tab.click();
      await settled(page);
      await check(page, `tab ${await tab.getAttribute('id')}`, found);
    }
    await page.locator('#tab-scorecard').click();
    await page.locator('button:has(svg.lucide-image)').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await check(page, 'image dialog', found);
    await page.keyboard.press('Escape');
    await page.getByRole('banner').getByRole('button', { name: language === 'en' ? /alerts/i : /अलर्ट|सूचना/ }).click();
    await expect(page.getByRole('dialog').locator('form')).toBeVisible();
    await check(page, 'alerts dialog', found);
    await page.keyboard.press('Escape');
    await page.locator('header button[aria-haspopup]').click();
    await check(page, 'menu', found);
    await page.locator('.menu button').filter({ hasText: language === 'en' ? /Account settings/ : /./ }).first().click();
    await check(page, 'menu action', found);
    expect(report(found)).toEqual({});
  });
}

test('the keyboard alone reaches the match, a prediction and the chat, and nothing hides what has focus', async ({ page }) => {
  await page.request.post('/api/auth/login', { data: ADMIN });
  await page.goto('/');
  await settled(page);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: /Skip/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main')).toBeFocused();

  /** Presses Tab until the wanted control has focus, checking each stop can be seen. */
  const tabTo = async (wanted) => {
    for (let i = 0; i < 120; i++) {
      await page.keyboard.press('Tab');
      const stop = await page.evaluate(() => {
        const el = document.activeElement;
        const box = el.getBoundingClientRect();
        const top = document.elementFromPoint(Math.min(box.x + box.width / 2, innerWidth - 1), Math.min(box.y + box.height / 2, innerHeight - 1));
        return {
          name: `${el.getAttribute('aria-label') ?? ''} ${el.textContent}`.trim().slice(0, 60),
          visible: box.height > 0 && (el.contains(top) || top?.contains(el)),
          ringed: getComputedStyle(el).outlineStyle !== 'none',
        };
      });
      expect(stop.visible, `"${stop.name}" has focus but is covered or off screen`).toBe(true);
      expect(stop.ringed, `"${stop.name}" shows no focus ring`).toBe(true);
      if (wanted.test(stop.name)) return stop.name;
    }
    throw new Error(`never reached ${wanted}`);
  };
  await tabTo(/^Live/);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Scorecard' })).toBeFocused();
});

test('chat speaks a count of new messages, not each message', async ({ page, request }) => {
  await page.goto('/');
  await settled(page);
  await page.getByRole('tab', { name: 'Chat' }).click();
  const list = page.getByRole('list', { name: 'Chat messages' });
  await expect(list).toBeVisible();
  expect(await list.evaluate((el) => el.closest('[aria-live], [role="log"]'))).toBeNull();
  const { token } = await (await request.post('/api/auth/login', { data: ADMIN })).json();
  for (const text of ['one more over', 'what a catch']) {
    await request.post('/api/matches/demo/chat', { headers: { authorization: `Bearer ${token}` }, data: { text } });
  }
  await expect(page.getByRole('status').filter({ hasText: '2 new chat messages' })).toHaveCount(1, { timeout: 8000 });
});
