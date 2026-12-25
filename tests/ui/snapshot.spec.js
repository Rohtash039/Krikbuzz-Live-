import { test, expect } from '@playwright/test';
import { ADMIN } from '../helpers/server.js';

test('a page that missed a long stretch is brought up to date in one piece', async ({ page, context, request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: ADMIN })).json();
  const simulate = () => request.post('/api/matches/demo/simulate', { headers: { authorization: `Bearer ${token}` }, data: { count: 36 } });
  const snapshots = [];
  page.on('websocket', (socket) => socket.on('framereceived', ({ payload }) => {
    if (payload.startsWith('{"type":"snapshot"')) snapshots.push(JSON.parse(payload));
  }));
  await simulate();
  await page.goto('/');
  const scoreboard = page.getByRole('region', { name: 'Scoreboard' });
  await expect(scoreboard).toBeVisible();

  await context.setOffline(true);
  await expect(page.getByText(/Last updated \d/)).toBeVisible();
  for (let i = 0; i < 4; i++) await simulate(); // 144 balls: more than is replayed one by one
  await context.setOffline(false);

  await expect.poll(() => snapshots.length, { timeout: 30_000 }).toBeGreaterThan(0);
  await expect(page.getByText(/Last updated \d/)).toHaveCount(0);
  await expect.poll(async () => {
    const { match } = await (await request.get('/api/matches/demo')).json();
    const { runs, wickets } = match.score.at(-1);
    return (await scoreboard.textContent()).includes(`${runs}/${wickets}`);
  }, { timeout: 15_000 }).toBe(true);
});
