import { test, expect } from '@playwright/test';
import { ADMIN } from '../helpers/server.js';
import { keptSignedIn } from './signed-in.js';

// No push service in a test browser: stand one in for the browser's side. The server is real.
const fakePush = () => {
  const make = () => ({
    endpoint: 'https://fcm.googleapis.com/fcm/send/ui-test',
    toJSON() { return { endpoint: this.endpoint, keys: { p256dh: 'k', auth: 'ui-secret' } }; },
    unsubscribe: async () => { localStorage.removeItem('fake-sub'); return true; },
  });
  const manager = {
    getSubscription: async () => (localStorage.getItem('fake-sub') ? make() : null),
    subscribe: async () => { localStorage.setItem('fake-sub', '1'); return make(); },
  };
  Object.defineProperty(navigator.serviceWorker, 'ready', { get: () => Promise.resolve({ pushManager: manager }) });
  window.Notification = { requestPermission: async () => 'granted' };
};

test('choose alerts, see them kept, and turn them off', async ({ page }) => {
  await page.addInitScript(fakePush);
  await page.goto('/');
  const bell = page.getByRole('button', { name: 'Wicket alerts' });
  await bell.click();
  const dialog = page.getByRole('dialog', { name: 'Match alerts' });
  await dialog.getByLabel('Results').check();
  await dialog.getByLabel('Delhi Falcons').check();
  await dialog.getByLabel('Do not disturb me between').check();
  await dialog.getByLabel('From').fill('22:00');
  await dialog.getByLabel('To', { exact: true }).fill('07:00');
  await dialog.getByRole('button', { name: 'Save alerts' }).click();
  await expect(dialog.getByText('Alerts saved.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(bell).toHaveAttribute('aria-pressed', 'true');

  await page.reload();
  await bell.click();
  await expect(dialog.getByLabel('Results')).toBeChecked();
  await expect(dialog.getByLabel('Delhi Falcons')).toBeChecked();
  await expect(dialog.getByLabel('From')).toHaveValue('22:00');
  await dialog.getByRole('button', { name: 'Close' }).click();

  // Where a match has ended there is nothing to choose, only a way to stop.
  const { token } = await (await (await keptSignedIn(page)).post('/api/auth/login', { data: ADMIN })).json();
  const headers = { authorization: `Bearer ${token}` };
  const { teams } = await (await page.request.get('/api/teams')).json();
  const { id } = await (await page.request.post('/api/admin/matches', { headers, data: { teamAId: teams[2].id, teamBId: teams[3].id } })).json();
  await page.request.patch(`/api/admin/matches/${id}`, { headers, data: { action: 'abandon' } });
  await page.goto(`/matches/${id}`);
  await bell.click();
  await expect(dialog.getByRole('button', { name: 'Turn alerts off' })).toBeVisible(); // loaded
  await expect(dialog.getByRole('button', { name: 'Save alerts' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Turn alerts off' }).click();
  await expect(bell).toHaveCount(0);
});
