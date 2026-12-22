import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, dropDb } from '../helpers/db.js';
import { startServer } from '../helpers/server.js';

const url = await freshDb('headers');
let server = await startServer(url, { SIM_ENABLED: 'false' });
after(async () => {
  await server.stop();
  await dropDb('headers');
});

const headers = async (path, init) => (await fetch(server.base + path, init)).headers;

test('every response carries a strict content policy', async () => {
  for (const path of ['/', '/api/health', '/api/matches', '/api/nope']) {
    const h = await headers(path);
    const csp = h.get('content-security-policy') ?? '';
    for (const rule of ["default-src 'self'", "script-src 'self'", "object-src 'none'", "frame-ancestors 'none'", "base-uri 'self'"]) {
      assert.ok(csp.includes(rule), `${path}: ${rule}`);
    }
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|\*/);
    assert.match(csp, /connect-src 'self' ws:\/\/localhost:\d+ wss:\/\/localhost:\d+/);
    assert.equal(h.get('x-content-type-options'), 'nosniff');
    assert.match(h.get('permissions-policy') ?? '', /microphone=\(self\)/, 'voice Ask still works');
    assert.equal(h.get('strict-transport-security'), null, 'no HSTS on plain local http');
  }
});

test('answers about accounts are never cached', async () => {
  const h = await headers('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(h.get('cache-control'), 'no-store');
});

test('a forged Host header cannot write into the policy', async () => {
  const http = await import('node:http');
  const csp = await new Promise((resolve) => {
    http.get(`${server.base}/api/health`, { headers: { host: "evil.test; script-src *" } },
      (res) => { res.resume(); resolve(res.headers['content-security-policy'] ?? ''); });
  });
  assert.doesNotMatch(csp, /evil|\*/);
});

test('production adds HSTS and upgrades insecure requests', async () => {
  await server.stop();
  server = await startServer(url, { SIM_ENABLED: 'false', NODE_ENV: 'production' });
  const h = await headers('/api/health');
  assert.match(h.get('strict-transport-security') ?? '', /max-age=31536000/);
  assert.match(h.get('content-security-policy'), /upgrade-insecure-requests/);
});
