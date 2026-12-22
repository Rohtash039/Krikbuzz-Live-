// Black-box tests of the required contract. Point BASE_URL at local or live.
// The /simulate success case needs ADMIN_EMAIL and ADMIN_PASSWORD.
import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';

const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const stamp = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;

async function call(path, { token, body, method } = {}) {
  const res = await fetch(BASE + path, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function fan(tag, extra = {}) {
  const email = `${tag}-${stamp}@test.local`;
  const res = await call('/api/auth/signup', { body: { email, password: 'secret123', name: tag, ...extra } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return { email, ...res.body };
}

/** Collects messages until `done(messages)` is true. */
function listen(query, done, timeout = 15_000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${BASE.replace(/^http/, 'ws')}/ws?${query}`);
    const messages = [];
    const timer = setTimeout(() => { ws.close(); reject(new Error('timed out')); }, timeout);
    ws.on('error', reject);
    ws.on('message', (raw) => {
      messages.push(JSON.parse(raw));
      if (done(messages)) { clearTimeout(timer); ws.close(); resolve(messages); }
    });
  });
}

const balls = (messages) => messages.filter((m) => m.type === 'ball');

test('health', async () => {
  assert.deepEqual((await call('/api/health')).body, { status: 'ok' });
});

test('signup, login, and roles that cannot be self-assigned', async () => {
  const user = await fan('auth', { role: 'admin' });
  assert.equal(user.user.role, 'fan');
  assert.ok(user.token);
  assert.equal(user.user.password_hash, undefined);
  const login = await call('/api/auth/login', { body: { email: user.email, password: 'secret123' } });
  assert.equal(login.status, 200);
  assert.equal(login.body.user.email, user.email);
  assert.equal((await call('/api/auth/login', { body: { email: user.email, password: 'wrong-one' } })).status, 401);
  assert.equal((await call('/api/auth/login', { body: { email: user.email, password: 'no' } })).status, 401);
  assert.equal((await call('/api/auth/signup', { body: { email: user.email, password: 'secret123', name: 'x' } })).status, 409);
});

test('simulate is admin only', async () => {
  const path = '/api/matches/demo/simulate';
  assert.equal((await call(path, { method: 'POST' })).status, 401);
  assert.equal((await call(path, { method: 'POST', token: (await fan('sim')).token })).status, 403);
  assert.equal((await call(path, { method: 'POST', token: 'nonsense' })).status, 401);
});

test('admin can simulate a ball', { skip: !process.env.ADMIN_PASSWORD && 'no admin credentials' }, async () => {
  const login = await call('/api/auth/login', { body: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD } });
  assert.equal(login.body.user.role, 'admin');
  const res = await call('/api/matches/demo/simulate', { token: login.body.token, body: { runs: 6 } });
  assert.equal(res.status, 200);
  assert.equal(res.body.balls[0].runs, 6);
});

test('matches and balls since a sequence number', async () => {
  const { body } = await call('/api/matches');
  assert.ok(body.matches.some((m) => m.id === 'demo'));
  await listen('matchId=demo', (m) => balls(m).length >= 2);
  const all = (await call('/api/matches/demo/balls?since=0')).body.balls;
  const since = all.at(-2).seq;
  const tail = (await call(`/api/matches/demo/balls?since=${since}`)).body.balls;
  assert.equal(tail[0].seq, since + 1);
  assert.equal((await call('/api/matches/nope/balls')).status, 404);
});

test('a reconnecting socket gets every missed ball in order, then live ones', async () => {
  const first = balls(await listen('matchId=demo', (m) => balls(m).length >= 1));
  const last = first.at(-1).seq;
  await new Promise((r) => setTimeout(r, 5000));
  const got = balls(await listen(`matchId=demo&since=${last}`, (m) => balls(m).length >= 4));
  got.forEach((ball, i) => assert.equal(ball.seq, last + 1 + i));
});

test('predictions lock and cannot be repeated', async () => {
  const { token } = await fan('predict');
  const { body } = await call('/api/matches/demo');
  const { run, innings, over } = body.match.openPrediction;
  const target = { run, innings, over: over <= 17 ? over + 2 : over };
  const send = (payload) => call('/api/matches/demo/predictions', { token, body: payload });
  assert.equal((await send({ ...target, bucket: '6-10' })).status, 201);
  assert.equal((await send({ ...target, bucket: '0-5' })).status, 409);
  assert.equal((await send({ ...target, bucket: '7' })).status, 400);
  assert.equal((await call('/api/matches/demo/predictions', { body: { ...target, bucket: '6-10' } })).status, 401);
  const live = (await call('/api/matches/demo/balls?since=0')).body.balls.at(-1);
  assert.equal((await send({ innings: live.innings, over: live.over, bucket: '6-10' })).status, 409);
  // The following match is open too.
  assert.equal((await send({ run: live.run + 1, innings: 1, over: 2, bucket: '11+' })).status, 201);
  const board = await call('/api/matches/demo/leaderboard');
  assert.ok(Array.isArray(board.body.leaderboard));
});

test('chat is rate limited to 5 messages per 10 seconds', async () => {
  const { token } = await fan('chatter');
  const statuses = [];
  for (let i = 0; i < 6; i++) {
    statuses.push((await call('/api/matches/demo/chat', { token, body: { text: `great match ${i}` } })).status);
  }
  assert.deepEqual(statuses, [201, 201, 201, 201, 201, 429]);
});

test('abusive chat is blocked with 422 and others arrive in real time', async () => {
  const { token } = await fan('mod');
  assert.equal((await call('/api/matches/demo/chat', { token, body: { text: 'you are a chutiya' } })).status, 422);
  const text = `what a shot ${stamp}`;
  const heard = listen('matchId=demo', (m) => m.some((x) => x.type === 'chat' && x.text === text));
  await new Promise((r) => setTimeout(r, 500));
  assert.equal((await call('/api/matches/demo/chat', { token, body: { text } })).status, 201);
  await heard;
});

test('ask answers from data and refuses what it cannot know', async () => {
  const ask = async (question) => (await call('/api/matches/demo/ask', { body: { question } })).body;
  assert.match((await ask('what is the score?')).answer, /\d+\/\d+/);
  const refused = await ask('Who will win the World Cup?');
  assert.equal(refused.answered, false);
  assert.match(refused.answer, /only answer/);
});
