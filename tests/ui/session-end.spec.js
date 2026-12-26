// A sign-in lasts as long as the site is open. These use a browser profile on disk, so that the
// browser can really be closed and started again, with and without restoring its tabs.
import { test, expect, chromium } from '@playwright/test';

const BASE = 'http://localhost:3210';
const channel = process.env.PW_CHANNEL || 'msedge';
const open = (profile, args = []) => chromium.launchPersistentContext(profile, { channel, args, baseURL: BASE });

const banner = (page) => page.getByRole('banner');
const account = (page) => banner(page).getByRole('button', { name: /^Account:/ });
const person = () => ({ email: `end-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@krik.dev`, password: 'secret123', name: 'Ira' });

/** Signs up through the interface, as a fan would. Returns the account and its first token. */
async function signUp(page, path = '/matches/demo') {
  const fan = person();
  await page.goto(path);
  if (!path.startsWith('/login')) await banner(page).getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: 'Sign up', exact: true }).click();
  await page.getByLabel('Name').fill(fan.name);
  await page.getByLabel('Email').fill(fan.email);
  await page.getByLabel('Password', { exact: true }).fill(fan.password);
  const answered = page.waitForResponse('**/api/auth/signup');
  await page.getByRole('button', { name: 'Create account' }).click();
  const { token } = await (await answered).json();
  await expect(account(page)).toBeVisible();
  return { ...fan, token };
}

async function expectLogin(page) {
  await expect(page).toHaveURL(`${BASE}/login`);
  await expect(page.getByRole('main').getByRole('button', { name: 'Log in', exact: true }).first()).toBeVisible();
  await expect(account(page)).toHaveCount(0);
}

test('reload, other pages and a second tab keep the session', async ({ context, page }) => {
  await signUp(page);
  await page.reload();
  await expect(account(page)).toBeVisible();
  await page.goto('/profile');
  await expect(account(page)).toBeVisible();
  await expect(page).toHaveURL(`${BASE}/profile`);
  const second = await context.newPage();
  await second.goto('/');
  await expect(account(second)).toBeVisible();
  await expect(second).toHaveURL(`${BASE}/`);
});

// These load the whole page again from history, which is also how a restored tab arrives.
test('pressing Back, after a typed address or a refresh, keeps the session', async ({ page }) => {
  await signUp(page);
  await page.goto('/tournaments'); // typed into the address bar
  await page.goBack();
  await expect(account(page)).toBeVisible();
  await expect(page).toHaveURL(`${BASE}/matches/demo`);

  await page.getByRole('link', { name: 'Matches', exact: true }).first().click(); // within the app
  await page.reload();
  await page.goBack();
  await expect(account(page)).toBeVisible();
  await expect(page).toHaveURL(`${BASE}/matches/demo`);
});

test('closing the site, then opening it again, asks to log in', async ({ playwright: _ }, testInfo) => {
  const context = await open(testInfo.outputPath('profile'));
  const first = context.pages()[0];
  await signUp(first);
  const elsewhere = await context.newPage(); // the browser stays open on a blank tab
  await first.close();
  await elsewhere.goto('/');
  await expectLogin(elsewhere);
  await context.close();
});

test('restarting the browser asks to log in', async ({ playwright: _ }, testInfo) => {
  const profile = testInfo.outputPath('profile');
  let context = await open(profile);
  await signUp(context.pages()[0]);
  await context.close();

  context = await open(profile);
  const page = context.pages()[0];
  await page.goto('/');
  await expectLogin(page);
  expect((await context.cookies()).map((c) => c.name)).not.toContain('krik_rt');
  await context.close();
});

test('a browser that restores its tabs does not restore the sign-in', async ({ playwright: _ }, testInfo) => {
  const profile = testInfo.outputPath('profile');
  let context = await open(profile);
  // The first tab is left blank: on the next launch the test runner puts its start page there.
  const first = await context.newPage();
  await signUp(first);
  for (const path of ['/matches', '/tournaments']) {
    const tab = await context.newPage();
    await tab.goto(path);
    await expect(account(tab)).toBeVisible();
  }
  // Moving about within the app before closing changes nothing.
  await first.getByRole('link', { name: 'Matches', exact: true }).first().click();
  await expect(first).toHaveURL(`${BASE}/matches`);
  await context.close();

  context = await open(profile, ['--restore-last-session']); // "continue where you left off"
  // Restored tabs are only loaded when somebody looks at them, so look at each one.
  const browser = await context.browser().newBrowserCDPSession();
  const { targetInfos } = await browser.send('Target.getTargets');
  const tabs = targetInfos.filter((target) => target.type === 'page' && target.url.startsWith(BASE));
  expect(tabs).toHaveLength(3);
  for (const { targetId } of tabs) await browser.send('Target.activateTarget', { targetId });
  const restored = () => context.pages().filter((p) => p.url().startsWith(BASE));
  await expect.poll(() => restored().length).toBe(3);
  for (const tab of restored()) await expectLogin(tab);
  await restored()[0].reload();
  await expectLogin(restored()[0]);
  await context.close();
});

test('logging out in one tab signs out the others, and the old token stops working', async ({ context, page, request }) => {
  const fan = await signUp(page);
  const second = await context.newPage();
  await second.goto('/profile');
  await expect(account(second)).toBeVisible();

  await account(page).click();
  await page.getByRole('button', { name: 'Log out', exact: true }).click();
  await expectLogin(page);
  await expectLogin(second); // nobody touched it
  await second.goBack();
  await expect(account(second)).toHaveCount(0);

  const me = await request.get('/api/auth/me', { headers: { Authorization: `Bearer ${fan.token}` } });
  expect(me.status()).toBe(401);
  // Logging out is a choice, so the live match is shown again on the next visit.
  await page.goto('/');
  await expect(banner(page).getByRole('button', { name: 'Log in' })).toBeVisible();
  await expect(page).toHaveURL(`${BASE}/`);
});

test('a session ended on the server sends the fan to log in', async ({ page, request }) => {
  const fan = await signUp(page);
  const { token } = await (await request.post('/api/auth/login', { data: { email: fan.email, password: fan.password } })).json();
  await request.post('/api/auth/logout-all', { headers: { Authorization: `Bearer ${token}` } });
  await account(page).click(); // still shown: nothing has asked the server since
  await page.getByRole('link', { name: 'Profile' }).click(); // the next thing that needs the session
  await expectLogin(page);
});

test('protected pages ask a visitor to log in, then bring them back', async ({ page }) => {
  for (const path of ['/profile', '/leagues', '/leagues/1', '/admin', '/admin/score/demo', '/moderate']) {
    await page.goto(path);
    await expectLogin(page);
  }
  await page.goto('/leagues');
  await expectLogin(page);
  await page.goto('/matches');
  await signUp(page, '/login'); // typed into the address bar, so there is no page to return to
  await expect(page).toHaveURL(`${BASE}/`);

  await account(page).click();
  await page.getByRole('button', { name: 'Log out', exact: true }).click();
  await expectLogin(page);
  await page.goto('/leagues');
  await signUpHere(page);
  await expect(page).toHaveURL(`${BASE}/leagues`);
});

/** The same, without leaving the login page the fan was sent to. */
async function signUpHere(page) {
  const fan = person();
  await page.getByRole('button', { name: 'Sign up', exact: true }).click();
  await page.getByLabel('Name').fill(fan.name);
  await page.getByLabel('Email').fill(fan.email);
  await page.getByLabel('Password', { exact: true }).fill(fan.password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(account(page)).toBeVisible();
}

test('a visitor can carry on without signing in, and is not asked again', async ({ context, page }) => {
  await page.goto('/'); // a first visit is never stopped
  await expect(page).toHaveURL(`${BASE}/`);
  await signUp(page);
  await page.close();

  const back = await context.newPage();
  await back.goto('/matches');
  await expectLogin(back);
  await back.getByRole('button', { name: 'Continue without signing in' }).click();
  await expect(back).toHaveURL(`${BASE}/`);
  await back.reload();
  await expect(banner(back).getByRole('button', { name: 'Log in' })).toBeVisible();
  await expect(back).toHaveURL(`${BASE}/`);
});

test('without a network nobody is sent to log in', async ({ context, page }) => {
  await signUp(page);
  await page.close();
  const back = await context.newPage();
  await back.route('**/api/auth/**', (route) => route.abort('internetdisconnected'));
  await back.goto('/matches/demo');
  await expect(banner(back).getByRole('button', { name: 'Log in' })).toBeVisible();
  await expect(back).toHaveURL(`${BASE}/matches/demo`);
});
