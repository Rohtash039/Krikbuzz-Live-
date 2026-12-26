import { test, expect } from '@playwright/test';
import { ADMIN } from '../helpers/server.js';
import { keptSignedIn } from './signed-in.js';

test('only staff see the delete button, and it removes the message for everyone', async ({ browser }) => {
  const fan = await (await browser.newContext()).newPage();
  await (await keptSignedIn(fan)).post('/api/auth/signup', { data: { email: `staff-${Date.now()}@krik.dev`, password: 'secret123', name: 'Kiran' } });
  await fan.goto('/');
  await fan.getByRole('tab', { name: 'Chat' }).click();
  const text = `delete me ${Date.now()}`;
  await fan.getByLabel('Message', { exact: true }).fill(text);
  await fan.getByRole('button', { name: 'Send' }).click();
  const mine = fan.getByRole('list', { name: 'Chat messages' }).getByText(text);
  await expect(mine).toBeVisible();
  await expect(fan.getByRole('button', { name: /^Remove message/ })).toHaveCount(0);

  const admin = await (await browser.newContext()).newPage();
  await (await keptSignedIn(admin)).post('/api/auth/login', { data: ADMIN });
  await admin.goto('/');
  await admin.getByRole('tab', { name: 'Chat' }).click();
  await admin.getByRole('button', { name: `Remove message from Kiran: ${text}` }).click();
  await expect(admin.getByRole('list', { name: 'Chat messages' }).getByText(text)).toHaveCount(0);
  await expect(mine).toHaveCount(0);
  await fan.context().close();
  await admin.context().close();
});
