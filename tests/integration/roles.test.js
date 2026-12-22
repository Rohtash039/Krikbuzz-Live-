import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { freshDb, dropDb, sql } from '../helpers/db.js';
import { startServer, waitFor, ADMIN } from '../helpers/server.js';

const url = await freshDb('roles');
const server = await startServer(url, { SIM_ENABLED: 'false' });
after(async () => {
  await server.stop();
  await dropDb('roles');
});

const admin = await server.adminToken();
const adminId = (await server.call('/api/auth/me', { token: admin })).body.user.id;
let n = 0;
async function fan(name = 'Fan') {
  const email = `r${n++}-${Date.now()}@krik.dev`;
  const res = await server.call('/api/auth/signup', { body: { email, password: 'secret123', name } });
  return { email, name, token: res.body.token, id: res.body.user.id };
}
const as = (token) => (method, path, body) => server.call(path, { method, token, body });
const boss = as(admin);
const say = (user, text) => server.call('/api/matches/demo/chat', { token: user.token, body: { text } });
const messages = async () => (await server.call('/api/matches/demo/chat')).body.messages;
const setRole = (id, role) => boss('POST', `/api/admin/users/${id}/role`, { role });

test('admin routes are closed to everyone else', async () => {
  const user = await fan();
  const mod = await fan();
  await setRole(mod.id, 'moderator');
  for (const [method, path] of [
    ['GET', '/api/admin/users'], ['GET', '/api/admin/audit'],
    ['POST', `/api/admin/users/${user.id}/role`], ['POST', `/api/admin/users/${user.id}/ban`],
    ['DELETE', `/api/admin/users/${user.id}/ban`],
  ]) {
    assert.equal((await server.call(path, { method })).status, 401, `anonymous ${method} ${path}`);
    assert.equal((await as(user.token)(method, path)).status, 403, `fan ${method} ${path}`);
    assert.equal((await as(mod.token)(method, path)).status, 403, `moderator ${method} ${path}`);
  }
  assert.equal((await as(mod.token)('POST', '/api/matches/demo/simulate', {})).status, 403);
});

test('a moderator can remove a message, for everyone, and a fan cannot', async () => {
  const author = await fan('Author');
  const other = await fan('Other');
  const mod = await fan('Mod');
  const sent = (await say(author, 'remove me please')).body.message;
  const events = [];
  const ws = new WebSocket(`${server.base.replace('http', 'ws')}/ws?matchId=demo`);
  ws.on('message', (raw) => events.push(JSON.parse(raw)));
  await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });

  const path = `/api/matches/demo/chat/${sent.id}`;
  assert.equal((await as(other.token)('DELETE', path)).status, 403);
  assert.equal((await setRole(mod.id, 'moderator')).status, 200);
  // The token they already hold picks the new role up at once.
  assert.equal((await as(mod.token)('GET', '/api/auth/me')).body.user.role, 'moderator');
  assert.equal((await as(mod.token)('DELETE', path)).status, 200);
  await waitFor(() => events.find((e) => e.type === 'chat_removed' && e.id === sent.id));
  ws.close();
  assert.ok(!(await messages()).some((m) => m.id === sent.id));
  assert.equal((await as(mod.token)('DELETE', path)).status, 404);
  assert.equal((await as(mod.token)('DELETE', '/api/matches/demo/chat/99999999999')).status, 404);

  await setRole(mod.id, 'fan');
  const again = (await say(author, 'still here')).body.message;
  assert.equal((await as(mod.token)('DELETE', `/api/matches/demo/chat/${again.id}`)).status, 403);
});

test('a banned fan cannot log in, chat or predict, but can still watch', async () => {
  const user = await fan();
  assert.equal((await boss('POST', `/api/admin/users/${user.id}/ban`)).status, 200);
  assert.equal((await say(user, 'hello')).status, 403);
  assert.equal((await as(user.token)('POST', '/api/matches/demo/predictions', { innings: 2, over: 20, bucket: '0-5' })).status, 403);
  assert.equal((await server.call('/api/auth/login', { body: { email: user.email, password: 'secret123' } })).status, 403);
  assert.equal((await server.call('/api/matches/demo/balls?since=0')).status, 200);

  assert.equal((await boss('DELETE', `/api/admin/users/${user.id}/ban`)).status, 200);
  assert.equal((await say(user, 'back again')).status, 201);

  await boss('POST', `/api/admin/users/${user.id}/ban`, { hours: 24 });
  const [{ hours }] = await sql(url, `SELECT round(extract(epoch FROM banned_until - now()) / 3600)::int AS hours FROM users WHERE id = $1`, [user.id]);
  assert.equal(hours, 24);
  assert.equal((await boss('POST', `/api/admin/users/${user.id}/ban`, { hours: -1 })).status, 400);
});

test('there is always an admin, and admins cannot be banned', async () => {
  assert.equal((await setRole(adminId, 'fan')).status, 409);
  assert.equal((await boss('POST', `/api/admin/users/${adminId}/ban`)).status, 409);
  const second = await fan('Second');
  await setRole(second.id, 'admin');
  assert.equal((await boss('POST', `/api/admin/users/${second.id}/ban`)).status, 409);
  assert.equal((await setRole(second.id, 'fan')).status, 200);
  assert.equal((await setRole(adminId, 'fan')).status, 409);
});

test('bad requests are refused', async () => {
  const user = await fan();
  assert.equal((await setRole(user.id, 'owner')).status, 400);
  assert.equal((await setRole(987654, 'fan')).status, 404);
  assert.equal((await setRole('abc', 'fan')).status, 404);
  assert.equal((await boss('POST', '/api/admin/users/987654/ban')).status, 404);
});

test('the admin can find users', async () => {
  const user = await fan('Findable');
  const { status, body } = await boss('GET', `/api/admin/users?q=${encodeURIComponent(user.email)}`);
  assert.equal(status, 200);
  assert.deepEqual(body.users.map((u) => [u.id, u.role, u.bannedUntil]), [[user.id, 'fan', null]]);
  assert.doesNotMatch(JSON.stringify(body), /password/);
});

test('every staff action is recorded, without personal data, and outlives the account', async () => {
  await sql(url, 'DELETE FROM audit_log');
  const user = await fan('Audited');
  const sent = (await say(user, 'audit me')).body.message;
  await setRole(user.id, 'moderator');
  await setRole(user.id, 'fan');
  await boss('POST', `/api/admin/users/${user.id}/ban`, { hours: 1 });
  await boss('DELETE', `/api/admin/users/${user.id}/ban`);
  await boss('DELETE', `/api/matches/demo/chat/${sent.id}`);
  await boss('POST', '/api/matches/demo/simulate', { runs: 4 });
  await boss('GET', '/api/admin/users');
  await setRole(987654, 'fan'); // refused, so nothing happened and nothing is recorded

  const { body } = await boss('GET', '/api/admin/audit');
  assert.deepEqual(body.entries.map((e) => e.action).reverse(),
    ['user.role', 'user.role', 'user.ban', 'user.unban', 'chat.remove', 'match.simulate', 'users.list']);
  assert.ok(body.entries.every((e) => e.actorId === adminId && e.actorRole === 'admin'));
  assert.equal(body.entries.at(-1).target, `user:${user.id}`);

  const login = await server.call('/api/auth/login', { body: { email: user.email, password: 'secret123' } });
  await as(login.body.token)('DELETE', '/api/me', { password: 'secret123' });
  const rows = await sql(url, 'SELECT * FROM audit_log');
  assert.ok(rows.some((r) => r.target === `user:${user.id}`));
  const text = JSON.stringify(rows);
  for (const secret of [user.email, 'Audited', 'audit me', ADMIN.email]) assert.ok(!text.includes(secret), secret);
});
