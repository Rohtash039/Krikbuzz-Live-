import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { ballWatch, alerter } from '../../server/src/alerts.js';
import { redact, safeError, frames } from '../../server/src/log.js';

test('one alert when the balls stop, one when they return, and no flapping', () => {
  const sent = [];
  let clock = 0;
  let last = null;
  const check = ballWatch({ lastBallAt: () => last, notify: (text) => sent.push(text), graceMs: 1000, quietMs: 60_000, now: () => clock });
  const at = (ms, ball) => {
    clock = ms;
    if (ball !== undefined) last = ball;
    check();
  };
  at(500);
  assert.deepEqual(sent, [], 'still starting');
  at(5000, 4000);
  at(12_000);
  assert.deepEqual(sent, [], '8 seconds is not yet 10');
  at(15_000);
  at(20_000);
  assert.deepEqual(sent, ['Krikbuzz: no ball for 11 seconds']);
  at(21_000, 20_500);
  assert.equal(sent.at(-1), 'Krikbuzz: balls are flowing again');
  at(40_000);
  assert.equal(sent.length, 2, 'too soon after the last alarm to raise another');
  at(90_000);
  assert.equal(sent.length, 3);
});

test('a demo that never starts is an alert once the grace period is over', () => {
  const sent = [];
  let clock = 0;
  const check = ballWatch({ lastBallAt: () => null, notify: (text) => sent.push(text), graceMs: 30_000, now: () => clock });
  clock = 29_000;
  check();
  clock = 31_000;
  check();
  assert.deepEqual(sent, ['Krikbuzz: no ball for 31 seconds']);
});

test('each chat service is sent the shape it reads', async () => {
  const bodies = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => { bodies.push(JSON.parse(body)); res.end(); });
  });
  await new Promise((resolve) => server.listen(0, resolve));
  await alerter(`http://localhost:${server.address().port}/hook`)('silence');
  assert.deepEqual(bodies, [{ text: 'silence' }]);
  const real = globalThis.fetch;
  const posted = [];
  globalThis.fetch = async (url, options) => { posted.push(JSON.parse(options.body)); return new Response(); };
  try {
    await alerter('https://discord.com/api/webhooks/1/x')('silence');
  } finally {
    globalThis.fetch = real;
  }
  assert.deepEqual(posted, [{ content: 'silence' }]);
  server.close();
});

test('nothing personal survives into what is written down', () => {
  assert.equal(redact('asha@example.com from 10.1.2.3 failed'), '[email] from [address] failed');
  const database = Object.assign(new Error('invalid input syntax for type integer: "my private words"'),
    { severity: 'ERROR', code: '22P02', detail: 'Key (email)=(asha@example.com) already exists.', table: 'users' });
  assert.deepEqual(safeError(database), { error: 'database error 22P02', table: 'users', constraint: undefined });
  assert.ok(frames(database).every((line) => line.startsWith('at ')), 'the stack keeps no message');
});
