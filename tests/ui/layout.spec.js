// Every page at a phone, tablet and desktop width: nothing scrolls sideways, nothing throws.
import { test, expect } from '@playwright/test';
import { ADMIN } from '../helpers/server.js';

const WIDTHS = [375, 768, 1440];
let pages;

test.beforeAll(async ({ request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: ADMIN })).json();
  const headers = { authorization: `Bearer ${token}` };
  // A finished demo match, so results, the table and player figures have something in them.
  for (let i = 0; i < 16 && (await request.get('/api/matches/demo-1')).status() !== 200; i++) {
    await request.post('/api/matches/demo/simulate', { headers, data: { count: 36 } });
  }
  const { teams } = await (await request.get('/api/teams')).json();
  const squads = await Promise.all(teams.slice(0, 2).map(async (t) => (await (await request.get(`/api/teams/${t.id}`)).json()).players));
  const made = async () => (await (await request.post('/api/admin/matches', { headers, data: { teamAId: teams[0].id, teamBId: teams[1].id } })).json()).id;
  const scheduled = await made();
  const started = await made();
  await request.patch(`/api/admin/matches/${started}`, {
    headers, data: { action: 'start', xiA: squads[0].slice(0, 11).map((p) => p.id), xiB: squads[1].slice(0, 11).map((p) => p.id) },
  });
  const { tournaments } = await (await request.get('/api/tournaments')).json();
  pages = [
    '/', '/matches', '/matches/demo-1', `/matches/${scheduled}`, `/matches/${started}`, `/teams/${teams[0].id}`,
    `/players/${squads[0][0].id}`, '/tournaments', `/tournaments/${tournaments.at(-1).id}`, '/profile', '/admin',
    `/admin/score/${started}`,
  ];
});

for (const width of WIDTHS) {
  test(`every page fits at ${width}px`, async ({ page }) => {
    test.setTimeout(90_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`));
    await page.setViewportSize({ width, height: 800 });
    await page.request.post('/api/auth/login', { data: ADMIN });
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
