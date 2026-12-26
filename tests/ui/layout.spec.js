// Every page at a phone, tablet and desktop width: nothing scrolls sideways, nothing throws.
import { test, expect } from '@playwright/test';
import { ADMIN } from '../helpers/server.js';
import { everyPage } from './all-pages.js';
import { keptSignedIn } from './signed-in.js';

const WIDTHS = [375, 768, 1440];
let pages;

test.beforeAll(async ({ request }) => {
  pages = await everyPage(request);
});

for (const width of WIDTHS) {
  test(`every page fits at ${width}px`, async ({ page }) => {
    test.setTimeout(90_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`));
    await page.setViewportSize({ width, height: 800 });
    await (await keptSignedIn(page)).post('/api/auth/login', { data: ADMIN });
    for (const path of pages) {
      await page.goto(path);
      await expect(page.locator('main')).toBeVisible();
      await expect(page.locator('main .skeleton')).toHaveCount(0);
      await page.waitForTimeout(250);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, path).toBeLessThanOrEqual(0);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${width}${path.replace(/\W+/g, '-')}.png` });
    }
    expect(errors).toEqual([]);
  });
}
