import { test, expect } from '@playwright/test';
import { keptSignedIn } from './signed-in.js';

const person = (name) => ({ email: `lg-${name}-${Date.now()}@krik.dev`, password: 'secret123', name });

test('start a league, invite a friend by link, see the table, and leave', async ({ browser }) => {
  const [asha, ben] = [person('Asha'), person('Ben')];
  const owner = await (await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] })).newPage();
  await (await keptSignedIn(owner)).post('/api/auth/signup', { data: asha });
  await owner.goto('/leagues');
  await expect(owner.getByText('You are not in a league yet.')).toBeVisible();
  await owner.getByLabel('League name').fill('Friday Club');
  await owner.getByRole('button', { name: 'Create' }).click();
  await expect(owner).toHaveURL(/\/leagues\/\d+$/);
  await expect(owner.getByRole('heading', { level: 1, name: 'Friday Club' })).toBeVisible();
  await owner.getByRole('button', { name: 'Copy invite link' }).click();
  const link = await owner.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(/\/leagues#join=[A-Z2-9]{8}$/);

  const friend = await (await browser.newContext()).newPage();
  await (await keptSignedIn(friend)).post('/api/auth/signup', { data: ben });
  await friend.goto(link);
  await expect(friend).toHaveURL(/\/leagues$/); // the code is taken out of the address
  await expect(friend.getByLabel('Invite code')).toHaveValue(link.split('=')[1]);
  await friend.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(friend.getByRole('heading', { level: 1, name: 'Friday Club' })).toBeVisible();
  await expect(friend.getByRole('row').filter({ hasText: 'Asha' })).toBeVisible();
  friend.on('dialog', (dialog) => dialog.accept());
  await friend.getByRole('button', { name: 'Leave this league' }).click();
  await expect(friend.getByText('You are not in a league yet.')).toBeVisible();
  await owner.context().close();
  await friend.context().close();
});

test('the Predict tab switches boards, and the profile shows badges', async ({ page }) => {
  await (await keptSignedIn(page)).post('/api/auth/signup', { data: person('Cara') });
  await page.goto('/');
  await page.getByRole('tab', { name: 'Predict' }).click();
  const boards = page.getByRole('group', { name: 'Which board' });
  await boards.getByRole('button', { name: 'This week' }).click();
  await expect(boards.getByRole('button', { name: 'This week' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText(/first 50 picks of each day/)).toBeVisible();
  await boards.getByRole('button', { name: 'This match' }).click();
  await expect(page.getByText(/first 50 picks of each day/)).toHaveCount(0);
  await page.goto('/profile');
  await expect(page.getByRole('heading', { name: 'Badges' })).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: '10 in a row' })).toContainText('Not yet');
  await page.getByRole('link', { name: 'Private leagues' }).click();
  await expect(page).toHaveURL(/\/leagues$/);
});
