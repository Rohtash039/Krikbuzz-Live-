import { test, expect } from '@playwright/test';

test('the app runs under its content policy without a single violation', async ({ page }) => {
  const violations = [];
  await page.exposeFunction('reportViolation', (v) => violations.push(v));
  await page.addInitScript(() => document.addEventListener('securitypolicyviolation',
    (e) => window.reportViolation(`${e.violatedDirective} ${e.blockedURI}`)));
  const response = await page.goto('/');
  expect(response.headers()['content-security-policy']).toContain("script-src 'self'");
  await page.locator('.teamrow, .hero-empty').first().waitFor();
  await expect(page.locator('.status-live')).toBeVisible(); // the socket connected
  for (const name of ['Scorecard', 'Stats', 'Predict', 'Chat', 'Ask AI', 'Live']) {
    await page.getByRole('tab', { name, exact: true }).click();
    await page.waitForTimeout(150);
  }
  await page.getByRole('banner').getByRole('button', { name: 'Log in' }).click();
  await page.waitForTimeout(200);
  expect(violations).toEqual([]);
});
