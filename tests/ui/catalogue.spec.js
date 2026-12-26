import { test, expect } from '@playwright/test';
import { ADMIN } from '../helpers/server.js';
import { keptSignedIn } from './signed-in.js';

const fan = { email: `cat-${Date.now()}@krik.dev`, password: 'secret123', name: 'Ila' };

test.beforeAll(async ({ request }) => {
  await request.post('/api/auth/signup', { data: fan });
});

const errorsOf = (page) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
};

test('from the points table to a team to a player, with working addresses', async ({ page }) => {
  const errors = errorsOf(page);
  await page.goto('/tournaments');
  await page.getByRole('link', { name: 'Mumbai Monsoon' }).click();
  await expect(page).toHaveURL(/\/teams\/\d+$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Mumbai Monsoon' })).toBeVisible();
  await page.getByRole('link', { name: 'Aarav Mehta' }).click();
  await expect(page).toHaveURL(/\/players\/\d+$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Aarav Mehta' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Batting' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Aarav Mehta' })).toBeVisible();
  await page.goto('/players/999999');
  await expect(page.getByText('Player not found')).toBeVisible();
  expect(errors).toEqual([]);
});

test('the profile shows a fan their predictions, and asks a visitor to log in', async ({ page }) => {
  await page.goto('/profile');
  await expect(page.getByRole('main').getByRole('button', { name: 'Log in' })).toBeVisible();
  await (await keptSignedIn(page)).post('/api/auth/login', { data: fan });
  await page.goto('/profile');
  await expect(page.getByRole('heading', { level: 1, name: 'Ila' })).toBeVisible();
  await expect(page.getByText('No predictions yet')).toBeVisible();
  await page.goto('/admin');
  await expect(page.getByText('This page is for admins')).toBeVisible();
});

test('an admin creates a player and a match, and starts it', async ({ page }) => {
  const errors = errorsOf(page);
  await (await keptSignedIn(page)).post('/api/auth/login', { data: ADMIN });
  await page.goto('/admin');
  const form = (name) => page.getByRole('form', { name });
  await form('Add a player').getByLabel('Team').selectOption({ label: 'Delhi Falcons' });
  await form('Add a player').getByLabel('Player name').fill(`New Face ${Date.now() % 100000}`);
  await form('Add a player').getByRole('button', { name: 'Add player' }).click();
  await expect(page.getByText('Player added')).toBeVisible();

  await form('New match').getByLabel('First team').selectOption({ label: 'Delhi Falcons' });
  await form('New match').getByLabel('Second team').selectOption({ label: 'Punjab Panthers' });
  await form('New match').getByLabel('Venue').fill('Desert Park');
  await form('New match').getByRole('button', { name: 'Create match' }).click();
  await expect(page.getByText('Match created')).toBeVisible();

  const card = page.getByRole('article').filter({ hasText: 'Desert Park' });
  await card.getByRole('button', { name: 'Toss and teams' }).click();
  await card.getByRole('button', { name: 'Start the match' }).click();
  await expect(card.getByRole('link', { name: 'Score this match' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('an admin finds a fan and bans them from the page', async ({ page }) => {
  await (await keptSignedIn(page)).post('/api/auth/login', { data: ADMIN });
  await page.goto('/admin');
  await page.getByLabel('Find a user').fill(fan.email);
  await page.getByRole('button', { name: 'Search' }).click();
  const row = page.getByRole('row').filter({ hasText: fan.email });
  await row.getByRole('button', { name: 'Ban for a day' }).click();
  await expect(row.getByRole('button', { name: 'Lift ban' })).toBeVisible();
  await row.getByRole('button', { name: 'Lift ban' }).click();
  await expect(row.getByRole('button', { name: 'Ban for a day' })).toBeVisible();
});

test('a team an admin has just added can be chosen straight away', async ({ page }) => {
  await (await keptSignedIn(page)).post('/api/auth/login', { data: ADMIN });
  await page.goto('/admin');
  const form = (name) => page.getByRole('form', { name });
  const teams = form('New match').getByLabel('First team').locator('option');
  await expect(teams.filter({ hasText: 'Delhi Falcons' })).toHaveCount(1); // the list has been fetched once
  const name = `Fresh XI ${Date.now() % 100000}`;
  await form('Add a team').getByLabel('Team name').fill(name);
  await form('Add a team').getByLabel('Short code').fill('FXI');
  await form('Add a team').getByRole('button', { name: 'Add team' }).click();
  await expect(page.getByText('Team added')).toBeVisible();
  await expect(teams.filter({ hasText: name })).toHaveCount(1);
});
