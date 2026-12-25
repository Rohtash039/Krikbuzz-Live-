import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { gunzipSync } from 'node:zlib';
import WebSocket from 'ws';
import { freshDb, dropDb, sql } from '../helpers/db.js';
import { startServer, waitFor } from '../helpers/server.js';

// Stand-ins for the chat webhook and the error tracker.
const received = { hook: [], sentry: [] };
const stand = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', () => {
    const raw = Buffer.concat(chunks);
    const body = (req.headers['content-encoding'] === 'gzip' ? gunzipSync(raw) : raw).toString();
    if (req.url === '/hook') received.hook.push(JSON.parse(body));
    else received.sentry.push(body);
    res.end('{}');
  });
});
await new Promise((resolve) => stand.listen(0, resolve));
const at = `localhost:${stand.address().port}`;

const url = await freshDb('ops');
const server = await startServer(url, {
  TICK_MS: '300', METRICS_TOKEN: 'metrics-secret', ALERT_WEBHOOK_URL: `http://${at}/hook`, ALERT_AFTER_MS: '1500',
  ALERT_GRACE_MS: '0', SENTRY_DSN: `http://key@${at}/1`,
});
after(async () => {
  await server.stop();
  stand.closeAllConnections();
  stand.close();
  await dropDb('ops');
});

const metrics = async (token = 'metrics-secret') => {
  const res = await fetch(`${server.base}/metrics`, { headers: { authorization: `Bearer ${token}` } });
  return { status: res.status, text: await res.text() };
};
const ready = async () => {
  const res = await fetch(`${server.base}/api/ready`);
  return { http: res.status, ...(await res.json()) };
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('ready while the demo bowls; health says only that the process is up', async () => {
  await waitFor(async () => (await ready()).http === 200);
  assert.deepEqual(Object.keys(await ready()).sort(), ['database', 'http', 'lastBallSeconds', 'status']);
  assert.deepEqual((await server.call('/api/health')).body, { status: 'ok' });
});

test('metrics need the token and cover what matters', async () => {
  assert.equal((await metrics('wrong')).status, 401);
  const ws = new WebSocket(`${server.base.replace('http', 'ws')}/ws?matchId=demo&since=0&v=2&r=1`);
  await new Promise((resolve) => ws.on('open', resolve));
  await sleep(1000);
  const { status, text } = await metrics();
  assert.equal(status, 200);
  for (const name of ['krik_connected_fans 1', 'krik_last_ball_age_seconds{match="demo"}', 'krik_ball_send_delay_seconds_count',
    'krik_ws_connections_total{reconnect="true"} 1', 'krik_http_request_seconds_bucket', 'krik_queue_jobs', 'krik_llm_calls_total',
    'krik_moderation_total', 'process_resident_memory_bytes']) {
    assert.ok(text.includes(name), name);
  }
  assert.doesNotMatch(text, /@/);
  ws.close();
});

test('every request has an id, and the log line for it has nothing personal', async () => {
  const res = await fetch(`${server.base}/api/auth/signup`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-request-id': 'trace-me-please-1' },
    body: JSON.stringify({ email: 'private.person@krik.dev', password: 'secret123', name: 'Private Person' }),
  });
  assert.equal(res.headers.get('x-request-id'), 'trace-me-please-1');
  assert.match((await fetch(`${server.base}/api/health`, { headers: { 'x-request-id': 'no good!' } })).headers.get('x-request-id'), /^[0-9a-f-]{36}$/);
  await waitFor(() => server.logs().includes('trace-me-please-1'));
  const line = server.logs().split('\n').find((l) => l.includes('trace-me-please-1'));
  assert.deepEqual(
    (({ level, msg, method, route, status }) => ({ level, msg, method, route, status }))(JSON.parse(line)),
    { level: 'info', msg: 'request', method: 'POST', route: '/api/auth/signup', status: 200 });
  assert.doesNotMatch(server.logs(), /private\.person|Private Person|127\.0\.0\.1/);
});

test('a server error is logged and tracked without what was in it', async () => {
  // A broken table makes a real database error on a route that carries a person's words.
  const { body } = await server.call('/api/auth/signup', { body: { email: 'boom@krik.dev', password: 'secret123', name: 'Boom' } });
  await sql(url, 'ALTER TABLE leagues RENAME TO leagues_gone');
  try {
    const res = await server.call('/api/leagues', { token: body.token, body: { name: 'Secret Club Name' } });
    assert.deepEqual([res.status, res.body], [500, { error: 'Something went wrong', code: 'server_error' }]);
  } finally {
    await sql(url, 'ALTER TABLE leagues_gone RENAME TO leagues');
  }
  await waitFor(() => received.sentry.some((envelope) => envelope.includes('database error')), { timeout: 8000 });
  const sent = received.sentry.join('\n');
  assert.doesNotMatch(sent, /Secret Club|boom@krik|authorization|Bearer/i);
  const logged = server.logs().split('\n').find((l) => l.includes('"request failed"'));
  assert.match(logged, /"error":"database error 42P01"/);
  assert.doesNotMatch(logged, /Secret Club/);
});

test('when the demo goes quiet it says so to the webhook, is not ready, and says when it is back', async () => {
  // Without the ball table the simulator cannot write: the database answers but nothing is bowled.
  await sql(url, 'ALTER TABLE balls RENAME TO balls_gone');
  try {
    await waitFor(() => received.hook.length === 1, { timeout: 8000 });
    assert.match(received.hook[0].text, /no ball for \d+ seconds/);
    const down = await ready();
    assert.deepEqual([down.http, down.status, down.database], [503, 'not ready', 'ok']);
  } finally {
    await sql(url, 'ALTER TABLE balls_gone RENAME TO balls');
  }
  await waitFor(() => received.hook.length === 2, { timeout: 8000 });
  assert.match(received.hook[1].text, /flowing again/);
  await waitFor(async () => (await ready()).http === 200);
});
