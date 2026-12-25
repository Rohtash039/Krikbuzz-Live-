// The database really goes away mid-match, then comes back. Uses its own throwaway Postgres
// container, so nothing else is disturbed. Needs Docker.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import pg from 'pg';
import { startServer, waitFor } from '../helpers/server.js';

const NAME = 'krik-outage-test';
const PORT = 5445;
const url = `postgres://postgres:pw@localhost:${PORT}/postgres`;
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
let available = true;
try { docker('version'); } catch { available = false; }

const answers = async () => {
  const client = new pg.Client({ connectionString: url });
  try {
    await client.connect();
    await client.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await client.end().catch(() => {});
  }
};

after(() => {
  if (available) try { docker('rm', '-f', NAME); } catch { /* never started */ }
});

test('with the database gone the alert still goes out, the server stays up, and balls resume', { skip: !available && 'no Docker' }, async () => {
  try { docker('rm', '-f', NAME); } catch { /* not left over */ }
  docker('run', '-d', '--name', NAME, '-e', 'POSTGRES_PASSWORD=pw', '-p', `${PORT}:5432`, 'postgres:17-alpine');
  await waitFor(answers, { timeout: 60_000, every: 500 });

  const hook = [];
  const stand = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => { hook.push(JSON.parse(body).text); res.end(); });
  });
  await new Promise((resolve) => stand.listen(0, resolve));
  const server = await startServer(url, {
    TICK_MS: '300', ALERT_WEBHOOK_URL: `http://localhost:${stand.address().port}/hook`, ALERT_AFTER_MS: '2000', ALERT_GRACE_MS: '0',
  });
  try {
    const lastSeq = async () => (await server.call('/api/matches/demo')).body.match.lastSeq;
    const ready = async () => {
      const res = await fetch(`${server.base}/api/ready`);
      return { http: res.status, ...(await res.json()) };
    };
    await waitFor(async () => (await lastSeq()) >= 3);

    docker('stop', NAME);
    await waitFor(() => hook.length >= 1, { timeout: 20_000 });
    assert.match(hook[0], /no ball for/);
    const down = await ready();
    assert.deepEqual([down.http, down.database], [503, 'down']);
    assert.deepEqual((await server.call('/api/health')).body, { status: 'ok' }, 'the process is still serving');
    const stoppedAt = await lastSeq(); // answered from memory

    docker('start', NAME);
    await waitFor(async () => (await lastSeq()) > stoppedAt + 2, { timeout: 60_000, every: 500 });
    await waitFor(() => hook.length >= 2, { timeout: 10_000 });
    assert.match(hook[1], /flowing again/);
    await waitFor(async () => (await ready()).http === 200, { timeout: 20_000, every: 500 });
  } finally {
    await server.stop();
    stand.close();
  }
});
