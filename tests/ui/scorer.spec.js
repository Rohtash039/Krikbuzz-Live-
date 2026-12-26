import { test, expect } from '@playwright/test';
import { ADMIN } from '../helpers/server.js';
import { keptSignedIn } from './signed-in.js';

test('score a short match on a phone, put a ball right, and watch it change elsewhere', async ({ browser, request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: ADMIN })).json();
  const headers = { authorization: `Bearer ${token}` };
  const { teams } = await (await request.get('/api/teams')).json();
  const [home, away] = teams;
  const squads = await Promise.all([home, away].map(async (t) => (await (await request.get(`/api/teams/${t.id}`)).json()).players));
  const { id } = await (await request.post('/api/admin/matches', { headers, data: { teamAId: home.id, teamBId: away.id, maxOvers: 2 } })).json();
  await request.patch(`/api/admin/matches/${id}`, {
    headers, data: { action: 'start', xiA: squads[0].slice(0, 11).map((p) => p.id), xiB: squads[1].slice(0, 11).map((p) => p.id) },
  });
  const [bat, field] = squads.map((s) => s.map((p) => p.name));

  const scorer = await (await browser.newContext({ viewport: { width: 375, height: 740 } })).newPage();
  const errors = [];
  scorer.on('pageerror', (e) => errors.push(e.message));
  await (await keptSignedIn(scorer)).post('/api/auth/login', { data: ADMIN });
  await scorer.goto(`/admin/score/${id}`);
  const score = scorer.getByRole('region', { name: 'Current score' });
  const runs = (n) => scorer.getByRole('button', { name: `Record ${n}`, exact: true }).click();
  const viewer = await (await browser.newContext()).newPage();
  await viewer.goto(`/matches/${id}`);

  await scorer.getByLabel('Striker', { exact: true }).selectOption(bat[0]);
  await scorer.getByLabel('Non-striker').selectOption(bat[1]);
  await scorer.getByLabel('Bowler', { exact: true }).selectOption(field[10]);
  await scorer.getByRole('button', { name: 'Start over' }).click();
  await expect(scorer.getByRole('button', { name: 'Start over' })).toHaveCount(0);

  await runs(1);
  await expect(score).toContainText('1/0');
  // After the single the partner faces; swapping gives the strike back.
  const facing = scorer.getByText(/^On strike:/);
  await expect(facing).toContainText(bat[1]);
  await scorer.getByRole('button', { name: 'Swap ends' }).click();
  await expect(facing).toContainText(bat[0]);
  await scorer.getByRole('button', { name: 'Swap ends' }).click();
  await runs(4);
  await expect(score).toContainText('5/0');
  await scorer.getByRole('button', { name: 'Wide', exact: true }).click();
  await runs(0);
  await expect(score).toContainText('6/0');

  await scorer.getByRole('button', { name: 'Wicket', exact: true }).click();
  await scorer.getByLabel('How out').selectOption('caught');
  await scorer.getByLabel('Fielder').selectOption(field[0]);
  await runs(0);
  await expect(score).toContainText('6/1');
  await scorer.getByLabel('New batter').selectOption(bat[2]);
  await runs(6);
  await expect(score).toContainText('12/1');
  await expect(viewer.getByRole('region', { name: 'Scoreboard' })).toContainText('12/1');

  // The four was really a two.
  await scorer.getByRole('button', { name: /^Correct .*: 4$/ }).click();
  const fix = scorer.getByRole('form', { name: 'Correct this ball' });
  await fix.getByLabel('Runs').selectOption('2');
  await fix.getByRole('button', { name: 'Save correction' }).click();
  await expect(score).toContainText('10/1');
  await expect(viewer.getByRole('region', { name: 'Scoreboard' })).toContainText('10/1');

  await scorer.getByRole('button', { name: 'Undo last entry' }).click();
  await expect(score).toContainText('4/1');
  expect(await scorer.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  const small = await scorer.getByRole('main').locator('button:visible, select:visible').evaluateAll((els) =>
    els.filter((el) => el.getBoundingClientRect().height < 44).map((el) => el.textContent || el.getAttribute('aria-label')));
  expect(small).toEqual([]);
  expect(errors).toEqual([]);
  await scorer.context().close();
  await viewer.context().close();
});
