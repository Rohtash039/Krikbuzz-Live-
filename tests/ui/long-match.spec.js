import { test, expect } from '@playwright/test';
import { ADMIN } from '../helpers/server.js';

test('a long match draws its newest overs first and earlier ones on request', async ({ page, request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: ADMIN })).json();
  const headers = { authorization: `Bearer ${token}` };
  const overs = async () => (await (await request.get('/api/matches/demo/scorecard')).json()).state.innings
    .reduce((n, inn) => n + inn.overRunsList.length, 0);
  // Ten completed overs of the match on now; a new match starts the count again.
  do await request.post('/api/matches/demo/simulate', { headers, data: { count: 36 } });
  while (await overs() < 10);
  // Nothing comes into view by itself here, so the button can be seen and pressed.
  await page.addInitScript(() => { window.IntersectionObserver = class { observe() {} disconnect() {} }; });
  await page.goto('/');
  const blocks = page.locator('.overblock');
  await expect(blocks).toHaveCount(6);
  await page.getByRole('button', { name: 'Show earlier overs' }).click();
  await expect.poll(() => blocks.count()).toBeGreaterThan(9);
});
