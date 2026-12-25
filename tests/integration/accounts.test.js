import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import WebSocket from 'ws';
import { freshDb, dropDb, sql } from '../helpers/db.js';
import { startServer, waitFor, ADMIN } from '../helpers/server.js';

const url = await freshDb('accounts');
const env = { SIM_ENABLED: 'false', LIMIT_MAIL_PER_USER: '50', LIMIT_LOGIN_PER_USER: '50' };
let server = await startServer(url, env);
after(async () => {
  await server.stop();
  await dropDb('accounts');
});

let n = 0;
async function fan(name = 'Asha') {
  const email = `a${n++}-${Date.now()}@krik.dev`;
  const res = await server.call('/api/auth/signup', { body: { email, password: 'secret123', name } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  ids.set(email, res.body.user.id);
  return { email, token: res.body.token, id: res.body.user.id };
}
const post = (path, body, token) => server.call(`/api/auth/${path}`, { body, token });
const login = (email, password) => post('login', { email, password });
/** The newest link of one kind that the server "sent" to an address. */
const ids = new Map(); // address -> user id, which is what the log names
const link = (email, kind) => [...server.logs().matchAll(
  new RegExp(`"userId":${ids.get(email) ?? -1},"link":"[^"]*#${kind}=([\\w-]+)"`, 'g'))].at(-1)?.[1];
const linkFor = (email, kind) => waitFor(() => link(email, kind));

test('signup sends a verification link that never has to be used', async () => {
  const user = await fan();
  const token = await linkFor(user.email, 'verify');
  assert.equal((await server.call('/api/auth/me', { token: user.token })).body.user.emailVerified, false);
  assert.equal((await server.call('/api/matches/demo/chat', { token: user.token, body: { text: 'hello all' } })).status, 201);
  assert.deepEqual(await sql(url, 'SELECT count(*)::int AS n FROM email_tokens WHERE token_hash = $1', [token]), [{ n: 0 }],
    'only a hash is stored');
  assert.equal((await post('verify', { token })).status, 200);
  assert.equal((await server.call('/api/auth/me', { token: user.token })).body.user.emailVerified, true);
  assert.equal((await post('verify', { token })).status, 400, 'once only');
});

test('a forgotten password: same answer for any email, a link that works once', async () => {
  const user = await fan();
  const known = await post('forgot', { email: user.email });
  const unknown = await post('forgot', { email: 'nobody@krik.dev' });
  assert.deepEqual(known, unknown);
  assert.equal(known.status, 200);
  const token = await linkFor(user.email, 'reset');
  assert.equal(link('nobody@krik.dev', 'reset'), undefined);

  assert.equal((await post('reset', { token, password: 'short' })).status, 400);
  assert.equal((await post('reset', { token, password: 'brand-new-pass' })).status, 200);
  assert.equal((await server.call('/api/auth/me', { token: user.token })).status, 401, 'other sessions end');
  assert.equal((await login(user.email, 'secret123')).status, 401);
  assert.equal((await login(user.email, 'brand-new-pass')).status, 200);
  assert.equal((await post('reset', { token, password: 'another-pass' })).status, 400, 'once only');
});

test('an expired link is refused', async () => {
  const user = await fan();
  await post('forgot', { email: user.email });
  const token = await linkFor(user.email, 'reset');
  await sql(url, `UPDATE email_tokens SET expires_at = now() - interval '1 second' WHERE user_id = $1`, [user.id]);
  assert.equal((await post('reset', { token, password: 'brand-new-pass' })).status, 400);
});

test('changing the password needs the old one and keeps only this session', async () => {
  const user = await fan();
  const elsewhere = (await login(user.email, 'secret123')).body.token;
  assert.equal((await post('change-password', { currentPassword: 'wrong-one', newPassword: 'brand-new-pass' }, user.token)).status, 403);
  assert.equal((await post('change-password', { currentPassword: 'secret123', newPassword: 'brand-new-pass' }, user.token)).status, 200);
  assert.equal((await server.call('/api/auth/me', { token: user.token })).status, 200);
  assert.equal((await server.call('/api/auth/me', { token: elsewhere })).status, 401);
});

test('display names are moderated, at signup and on change', async () => {
  const rude = await server.call('/api/auth/signup', { body: { email: 'r@krik.dev', password: 'secret123', name: 'chutiya' } });
  assert.equal(rude.status, 422);
  const user = await fan();
  const rename = (name) => server.call('/api/me', { method: 'PATCH', token: user.token, body: { name } });
  assert.equal((await rename('madarchod')).status, 422);
  assert.equal((await rename('  ')).status, 400);
  assert.equal((await rename('Asha K')).body.user.name, 'Asha K');
  const sent = await server.call('/api/matches/demo/chat', { token: user.token, body: { text: 'nice over' } });
  assert.equal(sent.body.message.name, 'Asha K');
});

async function playAndChat(user) {
  await server.call('/api/matches/demo/predictions', { token: user.token, body: { innings: 2, over: 20, bucket: '6-10' } });
  await server.call('/api/matches/demo/chat', { token: user.token, body: { text: 'come on' } });
}

test('a fan can export everything held about them', async () => {
  const user = await fan();
  await playAndChat(user);
  const { status, body } = await server.call('/api/me/export', { token: user.token });
  assert.equal(status, 200);
  assert.equal(body.account.email, user.email);
  assert.equal(body.predictions.length, 1);
  assert.equal(body.chat[0].text, 'come on');
  assert.ok(body.sessions.length);
  assert.doesNotMatch(JSON.stringify(body), /password|token_hash/);
  assert.equal((await server.call('/api/me/export')).status, 401);
});

test('deleting an account removes their data and their messages from open screens', async () => {
  const user = await fan('Gone');
  await playAndChat(user);
  const events = [];
  const ws = new WebSocket(`${server.base.replace('http', 'ws')}/ws?matchId=demo`);
  ws.on('message', (raw) => events.push(JSON.parse(raw)));
  await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });

  const remove = (password) => server.call('/api/me', { method: 'DELETE', token: user.token, body: { password } });
  assert.equal((await remove('wrong-one')).status, 403);
  assert.equal((await remove('secret123')).status, 200);
  await waitFor(() => events.some((e) => e.type === 'chat_removed'));
  ws.close();
  for (const table of ['users', 'chat', 'predictions', 'sessions', 'email_tokens']) {
    const column = table === 'users' ? 'id' : 'user_id';
    assert.deepEqual(await sql(url, `SELECT count(*)::int AS n FROM ${table} WHERE ${column} = $1`, [user.id]), [{ n: 0 }], table);
  }
  assert.equal((await server.call('/api/auth/me', { token: user.token })).status, 401);
  assert.equal((await server.call('/api/auth/signup', { body: { email: user.email, password: 'secret123', name: 'Back' } })).status, 200);
});

test('the only admin cannot delete themselves', async () => {
  const token = await server.adminToken();
  const res = await server.call('/api/me', { method: 'DELETE', token, body: { password: ADMIN.password } });
  assert.equal(res.status, 409);
});

test('in production with no email provider, everyone gets the same answer and nothing is logged', async () => {
  await server.stop();
  server = await startServer(url, { ...env, NODE_ENV: 'production' });
  const user = await fan();
  const known = await post('forgot', { email: user.email });
  assert.deepEqual(known, await post('forgot', { email: 'nobody@krik.dev' }));
  assert.equal(known.status, 503);
  await new Promise((r) => setTimeout(r, 2500));
  assert.doesNotMatch(server.logs(), /#(reset|verify)=/);
});

test('with a Brevo key: their API, a daily cap with room kept for resets, no test domains', async () => {
  const sent = [];
  const brevo = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => { sent.push({ key: req.headers['api-key'], ...JSON.parse(body) }); res.writeHead(201).end('{}'); });
  });
  await new Promise((resolve) => brevo.listen(0, resolve));
  await server.stop();
  await sql(url, 'DELETE FROM llm_usage');
  await sql(url, 'DELETE FROM jobs'); // nothing left over from the earlier servers
  server = await startServer(url, {
    ...env, BREVO_API_KEY: 'brevo-test-key', EMAIL_FROM: 'hello@krik.dev', APP_URL: 'https://krik.example.org',
    BREVO_API_URL: `http://localhost:${brevo.address().port}`, EMAIL_DAILY_CAP: '3', EMAIL_RESET_RESERVE: '1',
  });
  await server.call('/api/auth/signup', { body: { email: 'robot@load.test', password: 'secret123', name: 'Robot' } });
  const users = [await fan(), await fan(), await fan()];
  await waitFor(() => sent.length >= 2);
  await new Promise((r) => setTimeout(r, 3000));
  assert.equal(sent.length, 2, 'the last place is kept for resets');
  await post('forgot', { email: users[2].email });
  await waitFor(() => sent.length === 3);
  assert.match(sent[2].textContent, /#reset=/);
  brevo.close();
  assert.equal(sent[0].key, 'brevo-test-key');
  assert.equal(sent[0].sender.email, 'hello@krik.dev');
  assert.equal(sent[0].to[0].email, users[0].email);
  assert.match(sent[0].textContent, /https:\/\/krik\.example\.org\/#verify=[\w-]+/);
  assert.ok(sent[0].htmlContent.includes('#verify='));
  assert.doesNotMatch(server.logs(), /#verify=|brevo-test-key/);
});
