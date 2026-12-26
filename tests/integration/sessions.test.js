import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import jwt from 'jsonwebtoken';
import { freshDb, dropDb, sql } from '../helpers/db.js';
import { startServer, ADMIN } from '../helpers/server.js';

const url = await freshDb('sessions');
const env = { SIM_ENABLED: 'false' };
let server = await startServer(url, env);
after(async () => {
  await server.stop();
  await dropDb('sessions');
});

let n = 0;
/** Signs up a fan and returns the access token and the refresh cookie. */
async function fan() {
  const email = `s${n++}-${Date.now()}@test.local`;
  const { res, body, cookie } = await post('/api/auth/signup', { body: { email, password: 'secret123', name: 'Fan' } });
  assert.equal(res.status, 200);
  return { email, token: body.token, user: body.user, cookie };
}

async function post(path, { body, cookie, token, origin = server.base } = {}) {
  const res = await fetch(server.base + path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(origin && { origin }),
      ...(cookie && { cookie }),
      ...(token && { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(body ?? {}),
  });
  const set = res.headers.get('set-cookie');
  return { res, status: res.status, body: await res.json().catch(() => null), set, cookie: set?.split(';')[0] };
}

const me = (token) => server.call('/api/auth/me', { token });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('login sets a refresh cookie that scripts cannot read and other sites cannot send', async () => {
  const user = await fan();
  const login = await post('/api/auth/login', { body: { email: user.email, password: 'secret123' } });
  assert.match(login.set, /HttpOnly/);
  assert.match(login.set, /SameSite=Strict/);
  assert.match(login.set, /Path=\/api\/auth/);
  assert.doesNotMatch(login.set, /Secure/, 'plain http on localhost');
  assert.doesNotMatch(login.set, /Max-Age|Expires/i, 'the browser drops it when it closes');
  const stored = await sql(url, 'SELECT token_hash FROM refresh_tokens');
  assert.ok(stored.every((r) => !login.cookie.includes(r.token_hash)), 'only a hash is stored');
  assert.equal((await me(login.body.token)).status, 200, 'the token in the body works as a Bearer token');
  const { exp, iat } = jwt.decode(login.body.token);
  assert.equal(exp - iat, 2 * 60 * 60);
});

test('a refresh rotates the cookie, and tolerates two tabs asking at once', async () => {
  const { cookie } = await fan();
  const first = await post('/api/auth/refresh', { cookie });
  assert.equal(first.status, 200);
  assert.ok(first.body.token && first.cookie !== cookie);
  assert.doesNotMatch(first.set, /Max-Age|Expires/i, 'and so is the next one');
  const sameMoment = await post('/api/auth/refresh', { cookie });
  assert.equal(sameMoment.status, 200, 'within the grace period');
});

test('reusing an old refresh token later ends the whole session', async () => {
  const { cookie, token } = await fan();
  const next = await post('/api/auth/refresh', { cookie });
  await sleep(11_000);
  assert.equal((await post('/api/auth/refresh', { cookie })).status, 401, 'the stolen copy');
  assert.equal((await post('/api/auth/refresh', { cookie: next.cookie })).status, 401, 'and the newer one');
  assert.equal((await me(token)).status, 401, 'and the access token');
});

test('cookie requests must come from this site', async () => {
  const { cookie } = await fan();
  assert.equal((await post('/api/auth/refresh', { cookie, origin: 'https://evil.test' })).status, 403);
  assert.equal((await post('/api/auth/refresh', { cookie, origin: null })).status, 403);
  const anonymous = await post('/api/auth/refresh');
  assert.deepEqual([anonymous.status, anonymous.body], [200, { token: null, user: null }]);
});

test('log out ends this session at once; log out everywhere ends them all', async () => {
  const user = await fan();
  const other = await post('/api/auth/login', { body: { email: user.email, password: 'secret123' } });
  const out = await post('/api/auth/logout', { cookie: user.cookie });
  assert.equal(out.status, 200);
  assert.match(out.set, /Max-Age=0/);
  assert.equal((await me(user.token)).status, 401);
  assert.equal((await me(other.body.token)).status, 200);

  assert.equal((await post('/api/auth/logout-all', { token: other.body.token })).status, 200);
  assert.equal((await me(other.body.token)).status, 401);
  assert.equal((await post('/api/auth/refresh', { cookie: other.cookie })).status, 401);
});

test('a ban, a role change or a revoked session made elsewhere applies within 30 seconds', async () => {
  const [banned, demoted, ended] = [await fan(), await fan(), await fan()];
  await sql(url, `UPDATE users SET role = 'admin' WHERE id = $1`, [demoted.user.id]);
  const admin = () => server.call('/api/matches/demo/simulate', { token: demoted.token, body: {} });
  assert.equal((await admin()).status, 200);
  assert.equal((await me(banned.token)).status, 200);
  assert.equal((await me(ended.token)).status, 200);

  // Written straight to the database, as another instance would, so no cache is told.
  const changed = Date.now();
  await sql(url, `UPDATE users SET banned_until = 'infinity' WHERE id = $1`, [banned.user.id]);
  await sql(url, `UPDATE users SET role = 'fan' WHERE id = $1`, [demoted.user.id]);
  await sql(url, 'UPDATE sessions SET revoked_at = now() WHERE user_id = $1', [ended.user.id]);
  let seen;
  do {
    await sleep(1000);
    seen = [(await me(banned.token)).status, (await admin()).status, (await me(ended.token)).status];
  } while (seen.join() !== '403,403,401' && Date.now() - changed < 35_000);
  assert.deepEqual(seen, [403, 403, 401]);
  assert.ok(Date.now() - changed <= 31_000, `took ${Date.now() - changed}ms`);
  const login = await post('/api/auth/login', { body: { email: banned.email, password: 'secret123' } });
  assert.equal(login.status, 403, 'a banned account cannot log in');
  assert.equal((await post('/api/auth/refresh', { cookie: banned.cookie })).status, 401);
});

test('an old 7-day token, which has no session, is rejected', async () => {
  const { user } = await fan();
  const old = jwt.sign({ sub: String(user.id), role: 'admin', name: 'Fan' }, 'test-secret-only', { expiresIn: '7d' });
  assert.equal((await me(old)).status, 401);
});

test('an unknown email takes as long to refuse as a wrong password', async () => {
  const user = await fan();
  const time = async (email) => {
    const started = performance.now();
    const { status, body } = await post('/api/auth/login', { body: { email, password: 'wrong-password' } });
    return { ms: performance.now() - started, status, error: body.error };
  };
  const median = (list) => list.map((x) => x.ms).sort((a, b) => a - b)[Math.floor(list.length / 2)];
  const known = [], unknown = [];
  for (let i = 0; i < 7; i++) {
    known.push(await time(user.email));
    unknown.push(await time(`nobody-${i}@test.local`));
  }
  assert.deepEqual([unknown[0].status, unknown[0].error], [known[0].status, known[0].error]);
  assert.ok(median(unknown) > median(known) * 0.6, `unknown ${median(unknown)}ms, known ${median(known)}ms`);
});

test('resetting the admin password ends the admin sessions', async () => {
  const token = await server.adminToken();
  execFileSync(process.execPath, ['scripts/reset-admin.js'], {
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, DATABASE_URL: url, ADMIN_EMAIL: ADMIN.email, ADMIN_PASSWORD: ADMIN.password },
  });
  await sleep(31_000);
  assert.equal((await me(token)).status, 401);
});

test('in production the cookie is Secure', async () => {
  await server.stop();
  server = await startServer(url, { ...env, NODE_ENV: 'production' });
  const login = await post('/api/auth/login', { body: { email: ADMIN.email, password: ADMIN.password } });
  assert.match(login.set, /Secure/);
});
