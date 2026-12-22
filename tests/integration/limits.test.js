import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { freshDb, dropDb } from '../helpers/db.js';
import { startServer } from '../helpers/server.js';

const url = await freshDb('limits');
// Small numbers so each limit can be reached; the named header stands in for the proxy.
const server = await startServer(url, {
  SIM_ENABLED: 'false', CLIENT_IP_HEADER: 'x-test-ip',
  LIMIT_LOGIN_PER_IP: '25', LIMIT_SIGNUP_PER_IP: '5', LIMIT_PUSH_PER_IP: '4',
  LIMIT_WS_OPEN_PER_IP: '3', LIMIT_WS_NEW_PER_IP: '6',
});
after(async () => {
  await server.stop();
  await dropDb('limits');
});

async function post(path, body, ip) {
  const res = await fetch(server.base + path, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-test-ip': ip }, body: JSON.stringify(body),
  });
  return { status: res.status, retryAfter: res.headers.get('retry-after') };
}
const login = (email, password, ip) => post('/api/auth/login', { email, password }, ip);
const signup = (email, ip) => post('/api/auth/signup', { email, password: 'secret123', name: 'Fan' }, ip);

test('wrong passwords from one place cannot lock the owner out from another', async () => {
  await signup('victim@test.local', '10.0.0.9');
  const attacker = [];
  for (let i = 0; i < 14; i++) attacker.push((await login('victim@test.local', 'guess-number', '10.6.6.6')).status);
  assert.deepEqual(attacker.slice(0, 10), Array(10).fill(401));
  assert.deepEqual(attacker.slice(10), Array(4).fill(429));
  assert.equal((await login('victim@test.local', 'secret123', '10.0.0.9')).status, 200);
});

test('one address cannot try many accounts for ever', async () => {
  const statuses = [];
  for (let i = 0; i < 27; i++) statuses.push((await login(`someone-${i}@test.local`, 'guess-number', '10.7.7.7')).status);
  assert.equal(statuses.filter((s) => s === 429).length, 2);
});

test('signup is limited per address, and says when to come back', async () => {
  const results = [];
  for (let i = 0; i < 7; i++) results.push(await signup(`bulk-${i}@test.local`, '10.8.8.8'));
  assert.deepEqual(results.map((r) => r.status), [200, 200, 200, 200, 200, 429, 429]);
  assert.ok(Number(results.at(-1).retryAfter) > 0);
  assert.equal((await signup('elsewhere@test.local', '10.8.8.9')).status, 200);
});

test('push subscriptions are limited per address', async () => {
  const statuses = [];
  for (let i = 0; i < 6; i++) statuses.push((await post('/api/matches/demo/push', {}, '10.9.9.9')).status);
  assert.deepEqual(statuses, [400, 400, 400, 400, 429, 429]);
});

const socket = (ip) => new Promise((resolve) => {
  const ws = new WebSocket(`${server.base.replace('http', 'ws')}/ws?matchId=demo`, { headers: { 'x-test-ip': ip } });
  ws.on('open', () => resolve(ws));
  ws.on('unexpected-response', (_, res) => resolve(res.statusCode));
  ws.on('error', () => resolve('error'));
});

test('open sockets per address are capped, and closing one frees its place', async () => {
  const open = [await socket('10.1.1.1'), await socket('10.1.1.1'), await socket('10.1.1.1')];
  assert.ok(open.every((ws) => ws.readyState === WebSocket.OPEN));
  assert.equal(await socket('10.1.1.1'), 429);
  assert.equal((await socket('10.1.1.2')).readyState, WebSocket.OPEN);
  open[0].close();
  await new Promise((r) => setTimeout(r, 300));
  assert.equal((await socket('10.1.1.1')).readyState, WebSocket.OPEN);
});

test('new sockets per minute per address are capped', async () => {
  const seen = [];
  for (let i = 0; i < 8; i++) {
    const ws = await socket('10.2.2.2');
    seen.push(typeof ws === 'number' ? ws : 101);
    ws.close?.();
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.deepEqual(seen, [101, 101, 101, 101, 101, 101, 429, 429]);
});
