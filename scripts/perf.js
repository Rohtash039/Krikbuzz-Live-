// First-visit measurements of the home page in a throttled browser, against the budget in the
// brief: largest contentful paint under 2.5 s, layout shift under 0.1, scripts under 120 KB
// gzipped. A lab figure with a stated profile, not a measurement of real phones.
//   npm run perf        (needs the compose Postgres and Microsoft Edge, or PW_CHANNEL)
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { chromium, devices } from '@playwright/test';
import { freshDb, dropDb } from '../tests/helpers/db.js';
import { startServer } from '../tests/helpers/server.js';

// Lighthouse's mobile profile: slow 4G and a CPU four times slower than this machine's.
const NETWORK = { offline: false, latency: 150, downloadThroughput: 1_600_000 / 8, uploadThroughput: 750_000 / 8 };
const CPU = 4;
const RUNS = Number(process.env.RUNS || 5);
const BUDGET = { lcpMs: 2500, cls: 0.1, jsGzipKb: 120 };
const DIST = 'client/dist-perf';

execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--config', 'client/vite.config.js'],
  { stdio: 'pipe', env: { ...process.env, CLIENT_DIST: DIST } });
const url = await freshDb('perf');
const server = await startServer(url, { CLIENT_DIST: DIST });
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || 'msedge' });
const results = [];
try {
  const token = await server.adminToken();
  // A match well under way, as a visitor would usually find it.
  for (let i = 0; i < 3; i++) await server.call('/api/matches/demo/simulate', { token, body: { count: 30 } });
  for (let run = 0; run < RUNS; run++) {
    const context = await browser.newContext({ ...devices['Pixel 7'], serviceWorkers: 'block' }); // a first visit
    const page = await context.newPage();
    const session = await context.newCDPSession(page);
    await session.send('Network.enable');
    await session.send('Network.emulateNetworkConditions', NETWORK);
    await session.send('Emulation.setCPUThrottlingRate', { rate: CPU });
    await page.addInitScript(() => {
      window.seen = { lcp: 0, cls: 0 };
      new PerformanceObserver((list) => { for (const e of list.getEntries()) window.seen.lcp = e.startTime; })
        .observe({ type: 'largest-contentful-paint', buffered: true });
      new PerformanceObserver((list) => { for (const e of list.getEntries()) if (!e.hadRecentInput) window.seen.cls += e.value; })
        .observe({ type: 'layout-shift', buffered: true });
    });
    await page.goto(server.base, { waitUntil: 'load', timeout: 60_000 });
    await page.getByRole('region', { name: 'Scoreboard' }).waitFor({ timeout: 60_000 });
    await page.waitForTimeout(5000); // balls arrive, fonts swap, anything late has happened
    const seen = await page.evaluate(() => window.seen);
    const scripts = await page.evaluate(() => performance.getEntriesByType('resource')
      .filter((e) => e.name.endsWith('.js')).map((e) => new URL(e.name).pathname));
    const jsGzip = scripts.reduce((sum, path) => sum + gzipSync(readFileSync(`${DIST}${path}`)).length, 0);
    results.push({ lcpMs: Math.round(seen.lcp), cls: Number(seen.cls.toFixed(3)), jsGzipKb: Number((jsGzip / 1024).toFixed(1)), scripts: scripts.length });
    await context.close();
  }
} finally {
  await browser.close();
  await server.stop();
  await dropDb('perf');
}

console.table(results);
const median = (key) => results.map((r) => r[key]).sort((a, b) => a - b)[Math.floor(results.length / 2)];
let over = false;
for (const [key, limit] of Object.entries(BUDGET)) {
  const value = median(key);
  if (value > limit) over = true;
  console.log(`${key.padEnd(9)} median ${value}  budget ${limit}  ${value > limit ? 'OVER' : 'ok'}`);
}
process.exit(over ? 1 : 0);
