import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, dropDb } from '../helpers/db.js';
import { startServer } from '../helpers/server.js';

const url = await freshDb('clientip');
let server;
after(async () => {
  await server.stop();
  await dropDb('clientip');
});

// 130 questions, each claiming to come from a different address. The limit is 120 a minute.
async function statuses(header) {
  const seen = [];
  for (let i = 0; i < 130; i++) {
    const res = await fetch(`${server.base}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [header]: `10.0.${i}.1` },
      body: JSON.stringify({ question: 'score' }),
    });
    seen.push(res.status);
  }
  return seen;
}

test('a faked X-Forwarded-For does not get around a per-IP limit', async () => {
  server = await startServer(url, { SIM_ENABLED: 'false' });
  assert.ok((await statuses('x-forwarded-for')).includes(429));
});

test('behind a proxy, the named header is the client address', async () => {
  await server.stop();
  server = await startServer(url, { SIM_ENABLED: 'false', CLIENT_IP_HEADER: 'cf-connecting-ip' });
  assert.ok(!(await statuses('cf-connecting-ip')).includes(429));
});
