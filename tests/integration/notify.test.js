import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, dropDb, sql } from '../helpers/db.js';
import { startServer } from '../helpers/server.js';

const url = await freshDb('notify');
process.env.DATABASE_URL = url;
const { deliverNotifications } = await import('../../server/src/core/notify.js');
const { pool } = await import('../../server/src/db/pool.js');
// The server writes balls and queues alerts; delivery is driven from here with a fake sender.
const server = await startServer(url, { SIM_ENABLED: 'false', PUSH_WORKER: 'false', LIMIT_PUSH_PER_IP: '1000' });
after(async () => {
  await server.stop();
  await pool.end();
  await dropDb('notify');
});

const admin = await server.adminToken();
const bowl = (body) => server.call('/api/matches/demo/simulate', { token: admin, body });
const endpoint = (name) => `https://fcm.googleapis.com/fcm/send/${name}`;
const keys = { p256dh: 'key', auth: 'own-secret' };
const subscribe = (name, prefs = {}, match = 'demo') =>
  server.call(`/api/matches/${match}/push`, { body: { endpoint: endpoint(name), keys, ...prefs } });
const teams = await sql(url, 'SELECT id, name FROM teams ORDER BY id');
const idOf = (name) => teams.find((t) => t.name === name).id;
const jobs = () => sql(url, `SELECT payload FROM jobs WHERE kind = 'notify' ORDER BY id`).then((rows) => rows.map((r) => r.payload));
const clear = () => sql(url, 'DELETE FROM jobs; DELETE FROM push_subscriptions');

/** Runs the queue until nothing is due, collecting what was "sent". */
async function deliver(fail = () => null) {
  const sent = [];
  const send = async (subscription, payload) => {
    const status = fail(subscription.endpoint);
    if (status) throw Object.assign(new Error('push service says no'), { statusCode: status });
    sent.push({ endpoint: subscription.endpoint, ...JSON.parse(payload) });
  };
  for (let round = 0; round < 50; round++) {
    await sql(url, `UPDATE jobs SET run_at = now() WHERE kind = 'notify'`); // skip retry delays
    if (!(await jobs()).length) break;
    await deliverNotifications({ send });
  }
  return sent;
}

test('preferences are checked, kept, and only readable by their owner', async () => {
  for (const bad of [{ events: [] }, { events: ['gossip'] }, { teams: [999] }, { quiet: { from: 0, to: 1440, tz: 'UTC' } },
    { quiet: { from: 0, to: 60, tz: 'Mars/Base' } }]) {
    assert.equal((await subscribe('a', bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await subscribe('a')).status, 201);
  const [plain] = await sql(url, 'SELECT events, teams, match_id FROM push_subscriptions');
  assert.deepEqual(plain, { events: ['wicket'], teams: [], match_id: 'demo' }, 'as before');

  const prefs = { events: ['result', 'break'], teams: [idOf('Delhi Falcons')], followMatch: false, lang: 'hi', quiet: { from: 1320, to: 420, tz: 'Asia/Kolkata' } };
  assert.equal((await subscribe('a', prefs)).status, 201);
  const mine = await server.call('/api/matches/demo/push/preferences', { body: { endpoint: endpoint('a'), keys } });
  assert.deepEqual(mine.body, { ...prefs, events: ['result', 'break'] });
  const theirs = await server.call('/api/matches/demo/push/preferences', { body: { endpoint: endpoint('a'), keys: { ...keys, auth: 'guess' } } });
  assert.equal(theirs.status, 403);
  assert.equal((await subscribe('a', { keys: { ...keys, auth: 'guess' } })).status, 403);
  await clear();
});

test('each moment is queued once, and a correction queues nothing', async () => {
  await bowl({ runs: 0 });
  assert.deepEqual(await jobs(), [], 'nobody to tell');
  await clear();
  await subscribe('a', { events: ['wicket', 'break', 'result', 'start'] });
  await bowl({ wicket: true });
  assert.deepEqual((await jobs()).map((j) => j.kind), ['wicket']);
  for (let i = 0; i < 30 && !(await jobs()).some((j) => j.kind === 'break'); i++) await bowl({ count: 6, wicket: true });
  assert.equal((await jobs()).filter((j) => j.kind === 'break').length, 1);
  for (let i = 0; i < 60 && !(await jobs()).some((j) => j.kind === 'start'); i++) await bowl({ count: 36 });
  const kinds = (await jobs()).map((j) => j.kind);
  assert.equal(kinds.filter((k) => k === 'result').length, 1);
  assert.equal(kinds.filter((k) => k === 'start').length, 1);
  await clear();
});

test('everyone who asked is told once, past the old cap of 1,000, and only failures are retried', async () => {
  await sql(url, `INSERT INTO push_subscriptions (endpoint, match_id, data, events)
    SELECT '${endpoint('many-')}' || lpad(i::text, 5, '0'), 'demo',
           jsonb_build_object('endpoint', '${endpoint('many-')}' || lpad(i::text, 5, '0'), 'keys', '{}'::jsonb), '{wicket}'
      FROM generate_series(1, 1200) i`);
  await bowl({ wicket: true });
  const tries = {};
  const sent = await deliver((to) => {
    if (to.endsWith('many-00007')) { tries.flaky = (tries.flaky ?? 0) + 1; return tries.flaky === 1 ? 500 : null; }
    if (to.endsWith('many-00008')) { tries.down = (tries.down ?? 0) + 1; return 503; }
    return to.endsWith('many-00009') ? 410 : null;
  });
  assert.equal(sent.length, 1198);
  assert.equal(new Set(sent.map((s) => s.endpoint)).size, 1198, 'nobody twice');
  assert.equal(tries.down, 3, 'given up after three');
  assert.match(sent[0].title, /^WICKET! /);
  assert.equal(sent[0].url, '/matches/demo');
  assert.match(sent[0].tag, /^match-demo-\d+$/);
  assert.equal((await sql(url, 'SELECT count(*)::int AS n FROM push_subscriptions'))[0].n, 1199, 'the dead one is removed');
  await clear();
});

test('quiet hours and choices decide who hears', async () => {
  const [ball] = (await server.call('/api/matches/demo/balls?since=0')).body.balls.slice(-1);
  const playing = idOf(ball.battingTeam);
  const absent = teams.find((t) => t.name !== ball.battingTeam && t.name !== ball.bowlingTeam).id;
  const now = new Date();
  const minute = now.getUTCHours() * 60 + now.getUTCMinutes();
  const at = (offset) => (minute + offset + 1440) % 1440;
  const quiet = (from, to) => ({ quiet: { from: at(from), to: at(to), tz: 'UTC' } });
  await clear();
  await subscribe('match');
  await subscribe('team', { followMatch: false, teams: [playing], lang: 'hi' });
  await subscribe('other-team', { followMatch: false, teams: [absent] });
  await subscribe('results-only', { events: ['result'] });
  await subscribe('quiet', quiet(-60, 60));
  await subscribe('quiet-over-midnight', quiet(-1, -2)); // all day but a minute, whichever way it wraps
  await subscribe('quiet-later', quiet(60, 120));
  await bowl({ wicket: true });
  const sent = await deliver();
  const names = sent.map((s) => s.endpoint.split('/').at(-1)).sort();
  assert.deepEqual(names, ['match', 'quiet-later', 'team']);
  assert.match(sent.find((s) => s.endpoint.endsWith('/team')).title, /विकेट/);

  await bowl({ wicket: true });
  assert.deepEqual(await deliver(), [], 'not two wicket alerts within a minute');
  await clear();
});

test('an alert that has waited too long is dropped', async () => {
  await subscribe('late');
  await bowl({ wicket: true });
  await sql(url, `UPDATE jobs SET payload = jsonb_set(payload, '{at}', to_jsonb((extract(epoch FROM now()) * 1000 - 600000)::bigint))`);
  assert.deepEqual(await deliver(), []);
  assert.deepEqual(await jobs(), []);
});

test('a time zone is only kept if the database can use it, and one bad job strands no others', async () => {
  const zone = (tz) => subscribe('zone', { quiet: { from: 0, to: 60, tz } }).then((r) => r.status);
  assert.equal(await zone('+05:30'), 400);
  assert.equal(await zone('Etc/Nowhere'), 400);
  assert.equal(await zone('Asia/Calcutta'), 201, 'the old name browsers still report');
  await clear();
  await subscribe('ok');
  await sql(url, `INSERT INTO jobs (kind, payload) VALUES ('notify', $1)`, [JSON.stringify({ matchId: 'demo', kind: 'wicket', at: Date.now() })]);
  await bowl({ wicket: true });
  const sent = [];
  await deliverNotifications({ send: async (sub) => { sent.push(sub.endpoint); } });
  assert.equal(sent.length, 1, 'the good job after the broken one');
  await clear();
});

test('leaving "this match" unticked on another match keeps the one already followed', async () => {
  await sql(url, `INSERT INTO matches (id, name, source, status) VALUES ('other', 'Other', 'manual', 'live')`);
  assert.equal((await subscribe('two')).status, 201);
  const prefs = (match) => server.call(`/api/matches/${match}/push/preferences`, { body: { endpoint: endpoint('two'), keys } });
  await waitForMatch('other');
  assert.equal((await prefs('demo')).body.followMatch, true);
  assert.equal((await prefs('other')).body.followMatch, false, 'it is the demo that is followed');
  assert.equal((await subscribe('two', { followMatch: false, events: ['result'] }, 'other')).status, 201);
  assert.equal((await prefs('demo')).body.followMatch, true);
  assert.equal((await subscribe('two', { followMatch: false, events: ['result'] }, 'demo')).status, 201);
  assert.equal((await prefs('demo')).body.followMatch, false);
  await clear();
});

async function waitForMatch(id) {
  for (let i = 0; i < 40 && (await server.call(`/api/matches/${id}`)).status !== 200; i++) await new Promise((r) => setTimeout(r, 100));
}

test('the next match\'s start is heard even right after a result, as its own notification', async () => {
  await clear();
  await subscribe('keen', { events: ['result', 'start'] });
  // Bowl on until a new match has begun after a result.
  for (let i = 0; i < 80 && !(await jobs()).some((j, n, all) => j.kind === 'start' && all[0].kind === 'result'); i++) await bowl({ count: 36 });
  const queued = await jobs();
  assert.ok(queued.some((j) => j.kind === 'result') && queued.some((j) => j.kind === 'start'));
  const sent = await deliver();
  const after = sent.slice(sent.findIndex((s) => s.url === '/matches/demo'));
  assert.ok(after.length >= 2, `heard ${sent.length}`);
  const start = sent.find((s) => s.body === 'The match has started');
  assert.ok(start, `no start among ${sent.map((s) => s.body).join(' | ')}`);
  assert.notEqual(start.tag, after[0].tag, 'the start does not replace the result');
  await clear();
});
