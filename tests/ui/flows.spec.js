// The journeys that matter, through the screens as a person would use them.
import { test, expect } from '@playwright/test';
import { ADMIN } from '../helpers/server.js';
import { keptSignedIn } from './signed-in.js';

let headers;
test.beforeAll(async ({ request }) => {
  const { token } = await (await request.post('/api/auth/login', { data: ADMIN })).json();
  headers = { authorization: `Bearer ${token}` };
});
const bowl = (request, data) => request.post('/api/matches/demo/simulate', { headers, data });
const match = async (request) => (await (await request.get('/api/matches/demo')).json()).match;

test('sign up, predict the next over, and get the points when it is bowled', async ({ page, request }) => {
  await bowl(request, { count: 2 });
  await page.goto('/');
  await page.getByRole('banner').getByRole('button', { name: 'Log in' }).click();
  await expect(page).toHaveURL(/\/login$/);
  const form = page.getByRole('main');
  await form.getByRole('button', { name: 'Sign up' }).first().click();
  const name = `Kiran ${Date.now() % 100000}`;
  await form.getByLabel('Name').fill(name);
  await form.getByLabel('Email').fill(`flow-${Date.now()}@krik.dev`);
  await form.getByLabel('Password', { exact: true }).fill('secret123');
  await form.locator('form').getByRole('button', { name: /Create/ }).click();
  await expect(page).toHaveURL(/\/$/);

  await page.getByRole('tab', { name: 'Predict' }).click();
  await page.getByRole('button', { name: '0-5' }).first().click();
  await expect(page.getByRole('button', { name: '0-5' }).first()).toHaveAttribute('aria-pressed', 'true');

  // Nothing but dot balls, so the over picked scores no runs: exactly right, ten points.
  const panel = page.getByRole('tabpanel', { name: 'Predict' });
  await expect(async () => {
    await bowl(request, { runs: 0, count: 6 });
    await expect(panel).toContainText(/Points\s*10\s*Exact picks\s*1/, { timeout: 2000 });
  }).toPass({ timeout: 30_000 });
  await expect(panel).toContainText(name); // and on the table everyone sees
});

test('a fan who loses signal comes back to every ball, in order', async ({ page, context, request }) => {
  await bowl(request, { count: 2 });
  await page.goto('/');
  const lines = page.locator('.feed li.ball p');
  await expect(lines.first()).toBeVisible();
  const before = (await match(request)).lastSeq;

  await context.setOffline(true);
  await expect(page.getByText(/Last updated \d/)).toBeVisible();
  await bowl(request, { runs: 1, count: 5 });
  const { balls } = await (await request.get(`/api/matches/demo/balls?since=${before}`)).json();
  expect(balls).toHaveLength(5);
  await context.setOffline(false);

  // Newest first on screen.
  const missed = balls.map((ball) => ball.commentary).reverse();
  await expect.poll(async () => (await lines.allTextContents()).slice(0, 5), { timeout: 30_000 }).toEqual(missed);
  await expect(page.getByText(/Last updated \d/)).toHaveCount(0);
});

test('a scorer records a wicket, takes it back, and everyone sees both', async ({ browser, request }) => {
  const { teams } = await (await request.get('/api/teams')).json();
  const [home, away] = teams;
  const squads = await Promise.all([home, away].map(async (t) => (await (await request.get(`/api/teams/${t.id}`)).json()).players));
  const { id } = await (await request.post('/api/admin/matches', { headers, data: { teamAId: home.id, teamBId: away.id } })).json();
  await request.patch(`/api/admin/matches/${id}`, {
    headers, data: { action: 'start', xiA: squads[0].slice(0, 11).map((p) => p.id), xiB: squads[1].slice(0, 11).map((p) => p.id) },
  });
  const [bat, field] = squads.map((squad) => squad.map((p) => p.name));
  const scorer = await (await browser.newContext()).newPage();
  await (await keptSignedIn(scorer)).post('/api/auth/login', { data: ADMIN });
  await scorer.goto(`/admin/score/${id}`);
  const viewer = await (await browser.newContext()).newPage();
  await viewer.goto(`/matches/${id}`);
  const score = scorer.getByRole('region', { name: 'Current score' });
  const board = viewer.getByRole('region', { name: 'Scoreboard' });

  await scorer.getByLabel('Striker', { exact: true }).selectOption(bat[0]);
  await scorer.getByLabel('Non-striker').selectOption(bat[1]);
  await scorer.getByLabel('Bowler', { exact: true }).selectOption(field[10]);
  await scorer.getByRole('button', { name: 'Start over' }).click();
  await scorer.getByRole('button', { name: 'Record 4', exact: true }).click();
  await expect(score).toContainText('4/0');

  await scorer.getByRole('button', { name: 'Wicket', exact: true }).click();
  await scorer.getByLabel('How out').selectOption('bowled');
  await scorer.getByRole('button', { name: 'Record 0', exact: true }).click();
  await expect(score).toContainText('4/1');
  await expect(board).toContainText('4/1');

  await scorer.getByRole('button', { name: 'Undo last entry' }).click();
  await expect(score).toContainText('4/0');
  await expect(board).toContainText('4/0');
  await scorer.context().close();
  await viewer.context().close();
});
