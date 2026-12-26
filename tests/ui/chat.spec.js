import { test, expect } from '@playwright/test';
import { ADMIN } from '../helpers/server.js';
import { keptSignedIn } from './signed-in.js';

async function fan(browser, name) {
  const page = await (await browser.newContext()).newPage();
  await (await keptSignedIn(page)).post('/api/auth/signup', { data: { email: `chat-${name}-${Date.now()}@krik.dev`, password: 'secret123', name } });
  await page.goto('/');
  await page.getByRole('tab', { name: 'Chat' }).click();
  return page;
}
const log = (page) => page.getByRole('list', { name: 'Chat messages' });
const line = (page, text) => log(page).getByRole('listitem').filter({ hasText: text }).last();
async function send(page, text) {
  await page.getByLabel('Message', { exact: true }).fill(text);
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(log(page).getByText(text, { exact: true })).toBeVisible();
}
const actions = (page, name, text) => page.getByRole('button', { name: `Actions for ${name}: ${text}` }).click();

test('reply, react, report, block and delete, seen on both screens', async ({ browser }) => {
  const stamp = Date.now() % 100000;
  const [asha, ben] = [await fan(browser, 'Asha'), await fan(browser, 'Ben')];
  const hello = `hello ${stamp}`;
  await send(asha, hello);

  await actions(ben, 'Asha', hello);
  await ben.getByRole('button', { name: 'Reply' }).click();
  await expect(ben.getByText('Replying to Asha')).toBeVisible();
  const answer = `answer ${stamp}`;
  await send(ben, answer);
  await expect(line(asha, answer)).toContainText(hello); // quoted

  await actions(ben, 'Asha', hello);
  await ben.getByRole('button', { name: 'Fire', exact: true }).click();
  await expect(asha.getByRole('button', { name: 'Fire: 1' })).toBeVisible();

  await actions(ben, 'Asha', hello);
  await ben.getByRole('button', { name: 'Report' }).click();
  await ben.getByRole('button', { name: 'Spam' }).click();
  await expect(ben.getByText('Reported. A moderator will look.')).toBeVisible();

  // Asha deletes her message: it goes from both screens, and so does the quote of it.
  await actions(asha, 'Asha', hello);
  await asha.getByRole('button', { name: 'Delete my message' }).click();
  await expect(log(ben).getByText(hello)).toHaveCount(0);
  await expect(line(ben, answer)).not.toContainText(hello);

  // Ben blocks Asha and stops seeing what she says next.
  const again = `again ${stamp}`;
  await send(asha, again);
  await actions(ben, 'Asha', again);
  await ben.getByRole('button', { name: 'Block Asha' }).click();
  await expect(log(ben).getByText(again)).toHaveCount(0);
  const later = `later ${stamp}`;
  await send(asha, later);
  await expect(log(ben).getByText(later)).toHaveCount(0);

  // The moderator's page has the report, though its author removed the message.
  const boss = await (await browser.newContext()).newPage();
  await (await keptSignedIn(boss)).post('/api/auth/login', { data: ADMIN });
  await boss.goto('/moderate');
  const report = boss.getByRole('article').filter({ hasText: hello });
  await expect(report).toContainText('Already removed by its author');
  await report.getByRole('button', { name: 'Dismiss' }).click();
  await expect(report).toHaveCount(0);
  await asha.context().close();
  await ben.context().close();
  await boss.context().close();
});

test('a new match opens with an empty chat, without a reload', async ({ browser, request }) => {
  const asha = await fan(browser, 'Asha');
  const before = `before the new match ${Date.now() % 100000}`;
  await send(asha, before);
  await actions(asha, 'Asha', before);
  await asha.getByRole('button', { name: 'Reply' }).click(); // left half done as the match ends

  const { token } = await (await request.post('/api/auth/login', { data: ADMIN })).json();
  const bowl = async (count) => (await (await request.post('/api/matches/demo/simulate',
    { headers: { Authorization: `Bearer ${token}` }, data: { count } })).json()).balls;
  const [first] = await bowl(1);
  let { run } = first;
  for (let i = 0; i < 30 && run === first.run; i++) run = (await bowl(36)).at(-1).run;
  expect(run).toBe(first.run + 1);

  await expect(log(asha).getByText(before)).toHaveCount(0);
  await expect(asha.getByText('Replying to Asha')).toHaveCount(0);
  await send(asha, `first of the new match ${run}`);
  await asha.reload();
  await asha.getByRole('tab', { name: 'Chat' }).click();
  await expect(log(asha).getByText(`first of the new match ${run}`)).toBeVisible();
  await expect(log(asha).getByText(before)).toHaveCount(0);
  await asha.context().close();
});
