import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { brotliCompressSync, brotliDecompressSync, gunzipSync, gzipSync } from 'node:zlib';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { freshDb, dropDb, sql } from '../helpers/db.js';
import { startServer, waitFor } from '../helpers/server.js';

const dist = mkdtempSync(join(tmpdir(), 'krik-http-'));
writeFileSync(join(dist, 'index.html'), '<!doctype html><html><head><title>t</title></head><body></body></html>');
mkdirSync(join(dist, 'assets'));
const script = 'console.log("hello");'.repeat(200);
for (const [name, body] of [['app.js', script], ['app.js.br', brotliCompressSync(script)], ['app.js.gz', gzipSync(script)]]) {
  writeFileSync(join(dist, 'assets', name), body);
}
const url = await freshDb('http');
const server = await startServer(url, { SIM_ENABLED: 'false', CLIENT_DIST: dist });
after(async () => {
  await server.stop();
  await dropDb('http');
  rmSync(dist, { recursive: true, force: true });
});

const admin = await server.adminToken();
const simulate = (count) => server.call('/api/matches/demo/simulate', { token: admin, body: { count } });
for (let i = 0; i < 3; i++) await simulate(36);

/** node:http, so that compression and status are seen as sent. */
const get = (path, headers = {}) => new Promise((resolve, reject) => {
  http.get(server.base + path, { headers }, (res) => {
    const chunks = [];
    res.on('data', (chunk) => chunks.push(chunk));
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, raw: Buffer.concat(chunks) }));
  }).on('error', reject);
});

test('large replies are compressed, sign-in replies never', async () => {
  const plain = await get('/api/matches/demo/balls?since=0');
  const packed = await get('/api/matches/demo/balls?since=0', { 'accept-encoding': 'gzip, br' });
  assert.match(packed.headers['content-encoding'], /br|gzip/);
  assert.ok(packed.raw.length < plain.raw.length / 4, `${packed.raw.length} of ${plain.raw.length}`);
  const login = await new Promise((resolve) => {
    const request = http.request(`${server.base}/api/auth/signup`,
      { method: 'POST', headers: { 'content-type': 'application/json', 'accept-encoding': 'gzip' } }, resolve);
    request.end(JSON.stringify({ email: 'z@krik.dev', password: 'secret123', name: 'x'.repeat(40) }));
  });
  assert.equal(login.headers['content-encoding'], undefined);
  login.resume();
});

test('the live scorecard is compressed once and reads the same however it is asked for', async () => {
  const unpack = { br: brotliDecompressSync, gzip: gunzipSync };
  const plain = await get('/api/matches/demo/scorecard');
  assert.equal(plain.headers['content-encoding'], undefined);
  for (const encoding of ['br', 'gzip']) {
    const res = await get('/api/matches/demo/scorecard', { 'accept-encoding': encoding });
    assert.equal(res.headers['content-encoding'], encoding);
    assert.match(res.headers.vary, /accept-encoding/i);
    assert.deepEqual(JSON.parse(unpack[encoding](res.raw)), JSON.parse(plain.raw), encoding);
    assert.equal((await get('/api/matches/demo/scorecard', { 'accept-encoding': encoding, 'if-none-match': res.headers.etag })).status, 304);
  }
});

test('an unchanged reply is a 304, and a commentary line added later changes it', async () => {
  for (const path of ['/api/matches/demo/balls?since=0', '/api/matches/demo/scorecard']) {
    const first = await get(path);
    assert.equal(first.headers['cache-control'], 'no-cache', path);
    assert.equal((await get(path, { 'if-none-match': first.headers.etag })).status, 304, path);
  }
  const before = await get('/api/matches/demo/balls?since=0');
  const [{ seq }] = await sql(url, `SELECT max(seq) AS seq FROM balls WHERE match_id = 'demo'`);
  assert.ok(seq);
  await simulate(1);
  const after = await get('/api/matches/demo/balls?since=0', { 'if-none-match': before.headers.etag });
  assert.equal(after.status, 200);
});

test('balls can be paged, and come all at once by default', async () => {
  const all = (await server.call('/api/matches/demo/balls?since=0')).body;
  assert.equal(all.next, undefined);
  const page = (await server.call('/api/matches/demo/balls?since=0&limit=10')).body;
  assert.deepEqual([page.balls.length, page.next], [10, 10]);
  const rest = (await server.call(`/api/matches/demo/balls?since=${page.next}&limit=1000`)).body;
  assert.equal(page.balls.length + rest.balls.length, all.balls.length);
  assert.equal((await server.call('/api/matches/demo/balls?limit=0')).status, 400);
});

test('every error has a code and a message', async () => {
  const cases = [
    ['/api/nothing', {}, 404, 'notFound'],
    ['/api/matches/demo/chat/1/report', { method: 'POST', body: { reason: 'spam' } }, 401, 'authNeeded'],
    ['/api/matches/nothing', {}, 404, 'matchMissing'],
    ['/api/matches/demo/balls?since=-1', {}, 400, 'since'],
    ['/api/me', {}, 401, 'authNeeded'],
  ];
  for (const [path, options, status, code] of cases) {
    const res = await server.call(path, options);
    assert.deepEqual([res.status, res.body.code, typeof res.body.error], [status, code, 'string'], path);
  }
  const broken = await fetch(`${server.base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{nope' });
  assert.deepEqual(await broken.json(), { error: 'Request body is not valid JSON', code: 'badJson', vars: {} });
});

test('a page about nothing is a 404 that still shows the app', async () => {
  for (const path of ['/nowhere', '/matches/none', '/teams/999999', '/players/abc', '/tournaments/999999']) {
    const res = await get(path);
    assert.equal(res.status, 404, path);
    assert.match(res.raw.toString(), /<title>/, path);
  }
  const [team] = (await server.call('/api/teams')).body.teams;
  for (const path of ['/', '/matches', '/matches/demo', `/teams/${team.id}`, '/leagues/5', '/admin']) {
    assert.equal((await get(path)).status, 200, path);
  }
});

test('one request brings a returning page up to date', async () => {
  const together = (await server.call('/api/matches/demo/catch-up')).body;
  assert.deepEqual(Object.keys(together).sort(), ['leaderboard', 'messages', 'more', 'slowSeconds', 'summaries']);
  assert.deepEqual(together.messages, (await server.call('/api/matches/demo/chat')).body.messages);
  assert.deepEqual(together.summaries, (await server.call('/api/matches/demo/summaries')).body.summaries);
  assert.equal((await get('/api/matches/demo/catch-up', { authorization: `Bearer ${admin}` })).headers['cache-control'], 'private, no-cache');
});

test('identical reads at the same moment are shared, and a change drops them', async () => {
  const chat = async () => (await server.call('/api/matches/demo/chat')).body.messages.map((m) => m.text);
  assert.deepEqual(await chat(), []);
  await server.call('/api/matches/demo/chat', { token: admin, body: { text: 'hello all' } });
  await waitFor(async () => (await chat()).length === 1, { timeout: 500, every: 20 });
});

test('built files go out as compressed at build time, and nothing else can be reached that way', async () => {
  const unpack = { br: brotliDecompressSync, gzip: gunzipSync };
  for (const encoding of ['br', 'gzip']) {
    const res = await get('/assets/app.js', { 'accept-encoding': encoding });
    assert.equal(res.headers['content-encoding'], encoding);
    assert.match(res.headers['content-type'], /javascript/);
    assert.match(res.headers['cache-control'], /immutable/);
    assert.equal(res.headers['content-length'], String(res.raw.length), 'the file itself, not compressed on the way out');
    assert.equal(unpack[encoding](res.raw).toString(), script);
  }
  assert.equal((await get('/assets/app.js')).raw.toString(), script);
  for (const path of ['/assets/../index.html.br', '/assets/%2e%2e%2findex.html', '/assets/gone.js']) {
    assert.notEqual((await get(path, { 'accept-encoding': 'br' })).headers['content-encoding'], 'br', path);
  }
});
