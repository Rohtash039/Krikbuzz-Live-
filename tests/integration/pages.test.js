import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { freshDb, dropDb } from '../helpers/db.js';
import { startServer } from '../helpers/server.js';

const dist = mkdtempSync(join(tmpdir(), 'krik-dist-'));
writeFileSync(join(dist, 'index.html'), '<!doctype html><html><head><title>t</title></head><body></body></html>');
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
