import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { freshDb, dropDb } from '../helpers/db.js';
import { startServer } from '../helpers/server.js';

const dist = mkdtempSync(join(tmpdir(), 'krik-dist-'));
writeFileSync(join(dist, 'index.html'), '<!doctype html><html><head><meta name="description" content="d"><title>t</title></head><body></body></html>');
const url = await freshDb('pages');
let server = await startServer(url, { SIM_ENABLED: 'false', CLIENT_DIST: dist });
after(async () => {
  await server.stop();
  await dropDb('pages');
  rmSync(dist, { recursive: true, force: true });
});

/** fetch() will not send a made-up Host, so ask with node:http. */
const page = (path, headers = {}) => new Promise((resolve, reject) => {
  http.get(server.base + path, { headers }, (res) => {
    let body = '';
    res.on('data', (chunk) => { body += chunk; });
    res.on('end', () => resolve({ status: res.statusCode, body, cache: res.headers['cache-control'] }));
  }).on('error', reject);
});
const canonical = (body) => body.match(/<link rel="canonical" href="([^"]*)">/)?.[1] ?? null;

test('the root and the demo\'s own address name the same canonical page', async () => {
  for (const path of ['/', '/matches/demo']) {
    const res = await page(path, { host: 'evil.example' });
    assert.equal(res.status, 200, path);
    assert.equal(canonical(res.body), '/matches/demo', path);
    assert.doesNotMatch(res.body, /evil/);
    assert.equal(res.cache, 'no-cache');
  }
  assert.equal(canonical((await page('/matches')).body), '/matches');
  assert.equal(canonical((await page('/nothing/here')).body), null);
});

test('with APP_URL the canonical address is absolute', async () => {
  await server.stop();
  server = await startServer(url, { SIM_ENABLED: 'false', CLIENT_DIST: dist, APP_URL: 'https://krik.example.org/' });
  assert.equal(canonical((await page('/')).body), 'https://krik.example.org/matches/demo');
});

test('a script that is no longer there is a 404, not the page in disguise', async () => {
  const res = await page('/assets/index-old.js');
  assert.equal(res.status, 404);
  assert.doesNotMatch(res.body, /<html/);
});

/** A page from a server of its own, so no other test's settings apply. */
async function served(env, use) {
  const own = await startServer(url, { SIM_ENABLED: 'false', CLIENT_DIST: dist, ...env });
  try {
    return await use(own, async (path) => (await fetch(own.base + path)).text());
  } finally {
    await own.stop();
  }
}

test('a match, team or tournament page has its own title and link preview', () => served({}, async (own, html) => {
  await own.call('/api/matches/demo/simulate', { token: await own.adminToken(), body: { count: 2 } });
  const body = await html('/matches/demo');
  assert.match(body, /<title>[\w ]+ vs [\w ]+ · Krikbuzz Live<\/title>/);
  assert.match(body, /<meta property="og:title" content="[\w ]+ vs [\w ]+ · Krikbuzz Live">/);
  assert.match(body, /<meta property="og:description" content="[\w ]+ \d+\/\d+ \(\d+\.\d\)">/);
  assert.match(body, /<meta name="twitter:card" content="summary">/);
  assert.doesNotMatch(body, /og:image/, 'no address was configured, and the Host header is not trusted');
}));

test('a name typed by an admin cannot write HTML into the page', () => served({}, async (own, html) => {
  const name = `"><script>x()</script> & $' Co`;
  const made = await own.call('/api/admin/teams', { token: await own.adminToken(), body: { name, code: 'XS', color: '#112233' } });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const body = await html(`/teams/${made.body.id}`);
  assert.doesNotMatch(body, /<script>x/);
  assert.match(body, /<title>&quot;&gt;&lt;script&gt;x\(\)&lt;\/script&gt; &amp; \$&#39; Co · Krikbuzz Live<\/title>/);
}));

test('with a public address configured, previews name an image there', () => served({ APP_URL: 'https://cricket.example/' }, async (_own, html) => {
  const body = await html('/matches/demo');
  assert.match(body, /<meta property="og:image" content="https:\/\/cricket\.example\/social\.png">/);
  assert.match(body, /<meta property="og:url" content="https:\/\/cricket\.example\/matches\/demo">/);
  assert.match(body, /content="summary_large_image"/);
}));
