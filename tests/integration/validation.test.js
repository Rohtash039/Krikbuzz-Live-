// How every route answers good and bad input. The answers were recorded before input checking
// moved into schemas, so a change to any status, message or leniency shows up here.
// After a deliberate change: RECORD=1 node --test tests/integration/validation.test.js
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { freshDb, dropDb, sql } from '../helpers/db.js';
import { startServer } from '../helpers/server.js';

const FILE = fileURLToPath(new URL('../data/validation.json', import.meta.url));
const url = await freshDb('validation');
const server = await startServer(url, {
  SIM_ENABLED: 'false', LIMIT_PUSH_PER_IP: '1000', LIMIT_LOGIN_PER_USER: '1000', LIMIT_ASK_PER_IP: '1000',
  LIMIT_LEAGUE_JOIN_PER_USER: '1000', LIMIT_MAIL_PER_IP: '1000', LIMIT_MAIL_PER_USER: '1000',
});
after(async () => {
  await server.stop();
  await dropDb('validation');
});

const tokens = { admin: await server.adminToken() };
const ids = {};
for (const who of ['fan', 'other', 'chatter', 'talker', 'mod']) {
  const { body } = await server.call('/api/auth/signup', { body: { email: `${who}@krik.dev`, password: 'secret123', name: who } });
  tokens[who] = body.token;
  ids[who] = body.user.id;
}
await sql(url, `UPDATE users SET role = 'moderator' WHERE id = $1`, [ids.mod]);
tokens.mod = (await server.call('/api/auth/login', { body: { email: 'mod@krik.dev', password: 'secret123' } })).body.token;

/** Sends exactly what is given: a string body goes as it is, so broken JSON can be sent. */
async function send(method, path, body, who, type = 'application/json') {
  const res = await fetch(server.base + path, {
    method,
    headers: { ...(body !== undefined && { 'content-type': type }), ...(who && { authorization: `Bearer ${tokens[who]}` }) },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const reply = await res.json().catch(() => null);
  // Errors are kept whole. Of a success only the shape: ids, times and tokens differ every run.
  return res.status < 400 ? [res.status, Object.keys(reply ?? {}).sort().join(',')] : [res.status, reply];
}

const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/v', keys: { p256dh: 'k', auth: 'a' } };
const long = (n) => 'x'.repeat(n);
const email = (value) => ({ email: value, password: 'secret123', name: 'n' });

/** [method, path, body, who, content type] */
const CASES = () => [
  // signup and login
  ...[undefined, {}, [], 'null', '{bad', '"text"', long(11_000)].map((b) => ['POST', '/api/auth/signup', b]),
  ['POST', '/api/auth/signup', 'email=a', undefined, 'application/x-www-form-urlencoded'],
  ...[email(''), email(5), email(['a@b.co']), email('a@b'), email(`${long(200)}@b.co`), email('  Caps@Krik.dev '),
    { ...email('p1@krik.dev'), password: '12345' }, { ...email('p2@krik.dev'), password: 123456 },
    { ...email('p3@krik.dev'), password: long(201) }, { ...email('n1@krik.dev'), name: '' },
    { ...email('n2@krik.dev'), name: long(41) }, { ...email('n3@krik.dev'), name: 7 }, { ...email('n4@krik.dev'), name: 'chutiya' },
    { email: 'n5@krik.dev', password: 'secret123' }, { ...email('extra@krik.dev'), role: 'admin', more: 1 },
    email('fan@krik.dev'), { email: 'bad', password: '', name: '' }].map((b) => ['POST', '/api/auth/signup', b]),
  ...[undefined, {}, { email: 'fan@krik.dev' }, { email: 'fan@krik.dev', password: '' }, { email: 'fan@krik.dev', password: 'wrong' },
    { email: 'nobody@krik.dev', password: 'x' }, { email: 'FAN@krik.dev', password: 'secret123', x: 1 }, { email: 1, password: 2 },
    { email: 'fan@krik.dev', password: long(201) }].map((b) => ['POST', '/api/auth/login', b]),
  ['GET', '/api/auth/me'], ['GET', '/api/auth/me', undefined, 'fan'], ['POST', '/api/auth/refresh'], ['POST', '/api/auth/logout'],
  ['POST', '/api/auth/logout-all'],
  ...[undefined, {}, { token: 'nope' }, { token: 5 }].map((b) => ['POST', '/api/auth/verify', b]),
  ['POST', '/api/auth/resend'], ['POST', '/api/auth/resend', {}, 'fan'],
  ...[undefined, {}, { email: 'x' }, { email: 'fan@krik.dev' }, { email: 'nobody@krik.dev', password: 9 }].map((b) => ['POST', '/api/auth/forgot', b]),
  ...[undefined, {}, { password: '123' }, { password: 'secret123' }, { password: 'secret123', token: 'nope' }].map((b) => ['POST', '/api/auth/reset', b]),
  ['POST', '/api/auth/change-password', {}],
  ...[undefined, {}, { newPassword: '1' }, { newPassword: 'secret123' }, { newPassword: 'secret123', currentPassword: 'wrong' },
    { newPassword: 'secret123', currentPassword: 7 }].map((b) => ['POST', '/api/auth/change-password', b, 'other']),
  // the account
  ...[undefined, {}, { name: '' }, { name: long(41) }, { name: 'chutiya' }, { name: ' Fay ' }].map((b) => ['PATCH', '/api/me', b, 'fan']),
  ['PATCH', '/api/me', { name: 'x' }],
  ...['', '?before=abc', '?before=0', '?before=-1', '?before=1.5', '?before=5', '?before=1e3', '?before=2147483648', '?before=1&before=2']
    .map((q) => ['GET', `/api/me/predictions${q}`, undefined, 'fan']),
  ['GET', '/api/me/stats', undefined, 'fan'], ['GET', '/api/me/blocks', undefined, 'fan'], ['GET', '/api/me/export', undefined, 'fan'],
  ...[undefined, {}, { userId: 'abc' }, { userId: 0 }, { userId: ids.fan }, { userId: String(ids.other) }, { userId: 999999 }]
    .map((b) => ['POST', '/api/me/blocks', b, 'fan']),
  ['DELETE', '/api/me/blocks/abc', undefined, 'fan'], ['DELETE', `/api/me/blocks/${ids.other}`, undefined, 'fan'],
  ['DELETE', '/api/me/chat/abc', undefined, 'fan'], ['DELETE', '/api/me/chat/999999', undefined, 'fan'],
  ...[undefined, {}, { password: 'wrong' }, { password: 5 }].map((b) => ['DELETE', '/api/me', b, 'talker']),
  // matches, read by anyone
  ...['', '?before=nonsense', '?before=2020-01-01', '?before=', '?before=1&before=2'].map((q) => ['GET', `/api/matches${q}`]),
  ['GET', '/api/matches/demo'], ['GET', '/api/matches/nothing'], ['GET', `/api/matches/${long(90)}`],
  ...['', '?since=0', '?since=-1', '?since=abc', '?since=1.5', '?since=', '?since=1e2', '?since=0&limit=0', '?since=0&limit=1001',
    '?since=0&limit=5', '?limit=abc', '?limit=', '?since=1&since=2', '?extra=1'].map((q) => ['GET', `/api/matches/demo/balls${q}`]),
  ['GET', '/api/matches/demo/scorecard'], ['GET', '/api/matches/demo/summaries'], ['GET', '/api/matches/demo/catch-up'],
  ...['', '?period=match', '?period=week', '?period=all', '?period=', '?period=decade', '?period=week&period=all']
    .map((q) => ['GET', `/api/matches/demo/leaderboard${q}`]),
  // predictions
  ['POST', '/api/matches/demo/predictions', {}], ['POST', '/api/matches/nothing/predictions', {}],
  ['GET', '/api/matches/demo/predictions'], ['GET', '/api/matches/demo/predictions', undefined, 'fan'],
  ...[undefined, {}, { bucket: '1-2' }, { bucket: '0-5' }, { bucket: '0-5', innings: 0, over: 1 }, { bucket: '0-5', innings: 'x', over: 1 },
    { bucket: '0-5', innings: 3, over: 1 }, { bucket: '0-5', innings: 1, over: 0 }, { bucket: '0-5', innings: 1, over: 21 },
    { bucket: '0-5', innings: 1.5, over: 1 }, { bucket: '0-5', innings: '1', over: '2' }, { bucket: '0-5', innings: 1, over: 3, run: 9 },
    { bucket: '0-5', innings: 1, over: 4, run: '1', extra: true }, { bucket: '0-5', innings: 1, over: 2 }, { bucket: 5, innings: 1, over: 5 }]
    .map((b) => ['POST', '/api/matches/demo/predictions', b, 'fan']),
  // chat
  ['GET', '/api/matches/demo/chat'], ['GET', '/api/matches/demo/chat?before=abc'], ['GET', '/api/matches/demo/chat?before=0'],
  ['GET', '/api/matches/demo/chat?before=5'], ['GET', '/api/matches/demo/chat?before='], ['POST', '/api/matches/demo/chat', {}],
  ...[undefined, {}, { text: '   ' }, { text: 7 }, { text: long(301) }].map((b) => ['POST', '/api/matches/demo/chat', b, 'chatter']),
  ...[{ text: 'nice shot', replyTo: 'abc' }, { text: 'nice shot', replyTo: 999999 }, { text: 'you chutiya' },
    { text: 'well bowled', extra: 1 }, { text: 'lovely drive', replyTo: null }].map((b) => ['POST', '/api/matches/demo/chat', b, 'talker']),
  ...[undefined, {}, { reaction: 'nope' }, { reaction: 'like' }, { reaction: 'like', on: false }, { reaction: 'like', on: 'no' }]
    .map((b) => ['PUT', '/api/matches/demo/chat/1/reactions', b, 'fan']),
  ['PUT', '/api/matches/demo/chat/abc/reactions', { reaction: 'like' }, 'fan'],
  ['PUT', '/api/matches/demo/chat/999999/reactions', { reaction: 'like' }, 'fan'],
  ...[undefined, {}, { reason: 'nope' }, { reason: 'spam' }].map((b) => ['POST', '/api/matches/demo/chat/1/report', b, 'fan']),
  ['POST', '/api/matches/demo/chat/abc/report', { reason: 'spam' }, 'fan'],
  ['DELETE', '/api/matches/demo/chat/1', undefined, 'fan'], ['DELETE', '/api/matches/demo/chat/abc', undefined, 'admin'],
  // ask
  ...[undefined, {}, { question: '' }, { question: 5 }, { question: long(301) }, { question: 'what is the score' },
    { question: 'what is the score', extra: 1 }].map((b) => ['POST', '/api/matches/demo/ask', b]),
  // alerts
  ['GET', '/api/matches/demo/push-key'],
  ...[undefined, {}, { endpoint: 'http://x', keys: {} }, { ...sub, endpoint: 'https://evil.example/x' }, { ...sub, events: [] },
    { ...sub, events: 'wicket' }, { ...sub, events: ['gossip'] }, { ...sub, teams: 'a' }, { ...sub, teams: ['1'] },
    { ...sub, teams: [999] }, { ...sub, quiet: { from: -1, to: 2, tz: 'UTC' } }, { ...sub, quiet: { from: 0, to: 1440, tz: 'UTC' } },
    { ...sub, quiet: { from: 0, to: 60, tz: 'Mars/Base' } }, { ...sub, quiet: {} }, { ...sub, quiet: 'no' },
    { ...sub, lang: 'fr', followMatch: 0 }, sub].map((b) => ['POST', '/api/matches/demo/push', b]),
  ...[undefined, {}, { endpoint: sub.endpoint }, { endpoint: sub.endpoint, keys: { auth: 'wrong' } }, sub]
    .map((b) => ['POST', '/api/matches/demo/push/preferences', b]),
  ...[undefined, {}, { endpoint: sub.endpoint, keys: { auth: 'wrong' } }, sub].map((b) => ['DELETE', '/api/matches/demo/push', b]),
  // catalogue
  ['GET', '/api/teams'], ['GET', '/api/teams/1'], ['GET', '/api/teams/abc'], ['GET', '/api/teams/0'], ['GET', '/api/teams/999999'],
  ['GET', '/api/players/1'], ['GET', '/api/players/abc'], ['GET', '/api/players/999999'],
  ['GET', '/api/tournaments'], ['GET', '/api/tournaments?before=abc'], ['GET', '/api/tournaments?before=2'],
  ['GET', '/api/tournaments/abc'], ['GET', '/api/tournaments/999999'],
  // leagues
  ['GET', '/api/leagues'], ['GET', '/api/leagues', undefined, 'fan'],
  ...[undefined, {}, { name: 'ab' }, { name: long(41) }, { name: 5 }, { name: 'chutiya club' }, { name: 'Office XI', extra: 1 }]
    .map((b) => ['POST', '/api/leagues', b, 'fan']),
  ...[undefined, {}, { code: 5 }, { code: 'short' }, { code: 'ZZZZZZZZ' }].map((b) => ['POST', '/api/leagues/join', b, 'other']),
  ['GET', '/api/leagues/abc', undefined, 'fan'], ['GET', '/api/leagues/999999', undefined, 'fan'],
  ['GET', '/api/leagues/1', undefined, 'other'], ['GET', '/api/leagues/1?period=decade', undefined, 'fan'],
  ['GET', '/api/leagues/1?period=match', undefined, 'fan'],
  ['DELETE', '/api/leagues/1', undefined, 'other'], ['DELETE', '/api/leagues/1/members/abc', undefined, 'fan'],
  ['DELETE', '/api/leagues/1/members/me', undefined, 'other'], ['DELETE', `/api/leagues/1/members/${ids.other}`, undefined, 'fan'],
  // admin: users
  ['GET', '/api/admin/users'], ['GET', '/api/admin/users', undefined, 'fan'],
  ...['', '?q=fan', '?q=a&q=b', '?before=abc', '?before=3'].map((q) => ['GET', `/api/admin/users${q}`, undefined, 'admin']),
  ...[undefined, {}, { role: 'king' }, { role: 'fan' }].map((b) => ['POST', `/api/admin/users/${ids.chatter}/role`, b, 'admin']),
  ['POST', '/api/admin/users/abc/role', { role: 'fan' }, 'admin'], ['POST', '/api/admin/users/999999/role', { role: 'fan' }, 'admin'],
  ...[{ hours: 0 }, { hours: '5' }, { hours: 87_601 }, { hours: 1.5 }, { hours: 1 }, { hours: null }, undefined]
    .map((b) => ['POST', `/api/admin/users/${ids.chatter}/ban`, b, 'admin']),
  ['POST', '/api/admin/users/999999/ban', {}, 'admin'], ['DELETE', `/api/admin/users/${ids.chatter}/ban`, undefined, 'admin'],
  ['DELETE', '/api/admin/users/abc/ban', undefined, 'admin'],
  // admin: catalogue
  ...[undefined, {}, { name: long(41), code: 'AB', color: '#112233' }, { name: 'N', code: 'ABCDE', color: '#112233' },
    { name: 'N', code: 'AB', color: 'red' }, { name: 'N', code: 'AB' }, { name: 'Mumbai Monsoon', code: 'AB', color: '#112233' },
    { name: ' New Side ', code: 'ns', color: '#112233' }].map((b) => ['POST', '/api/admin/teams', b, 'admin']),
  ...[undefined, {}, { teamId: 'abc' }, { teamId: 1 }, { teamId: '1', name: long(41) }, { teamId: 999999, name: 'N' },
    { teamId: 1, name: 'Aarav Mehta' }, { teamId: '1', name: 'Val Player' }].map((b) => ['POST', '/api/admin/players', b, 'admin']),
  ...[undefined, {}, { name: long(61) }, { name: 'Cup' }, { name: 'Cup' }].map((b) => ['POST', '/api/admin/tournaments', b, 'admin']),
  ...[undefined, {}, { source: 'x' }, { maxOvers: 0 }, { maxOvers: '20' }, { maxOvers: 51 }, { startsAt: 'soon' },
    { teamAId: 1 }, { teamAId: 1, teamBId: 1 }, { teamAId: 1, teamBId: 999999 }, { teamAId: 1, teamBId: 2, tournamentId: 'abc' },
    { teamAId: 1, teamBId: 2, tournamentId: 999999 }, { teamAId: 1, teamBId: 2, venue: long(81) },
    { teamAId: '1', teamBId: '2', venue: '', startsAt: '2030-01-01', extra: 1 }].map((b) => ['POST', '/api/admin/matches', b, 'admin']),
  ...[undefined, {}, { action: 'go' }, { action: 'start' }].map((b) => ['PATCH', '/api/admin/matches/nothing', b, 'admin']),
  ...['jobs', 'ai', 'audit', 'audit?before=abc', 'audit?before=3'].map((p) => ['GET', `/api/admin/${p}`, undefined, 'admin']),
  ['POST', '/api/admin/jobs/abc/retry', undefined, 'admin'], ['POST', '/api/admin/jobs/999999/retry', undefined, 'admin'],
  ['DELETE', '/api/admin/jobs/999999', undefined, 'admin'],
  // simulate and hand scoring
  ['POST', '/api/matches/demo/simulate', {}], ['POST', '/api/matches/demo/simulate', {}, 'fan'],
  ...[{ count: 0 }, { count: 37 }, { count: 'x' }, { runs: 5 }, { runs: '4' }, { extraType: 'x' }, { count: '2' }, { wicket: 'yes', count: 1 },
    undefined].map((b) => ['POST', '/api/matches/demo/simulate', b, 'admin']),
  ...[undefined, {}, { expectedSeq: '1' }, { expectedSeq: 1 }].map((b) => ['POST', '/api/matches/demo/events', b, 'admin']),
  ...[undefined, {}].map((b) => ['POST', '/api/matches/demo/corrections', b, 'admin']),
  // moderation
  ['GET', '/api/moderation/reports'], ['GET', '/api/moderation/reports', undefined, 'fan'], ['GET', '/api/moderation/reports', undefined, 'mod'],
  ['POST', '/api/moderation/reports/abc/dismiss', undefined, 'mod'], ['POST', '/api/moderation/reports/999999/dismiss', undefined, 'mod'],
  ...[undefined, {}, { minutes: 0 }, { minutes: '5' }, { minutes: 10_081 }, { minutes: 5 }]
    .map((b) => ['POST', `/api/moderation/users/${ids.chatter}/mute`, b, 'mod']),
  ['POST', '/api/moderation/users/999999/mute', {}, 'mod'], ['POST', `/api/moderation/users/${ids.mod}/mute`, {}, 'mod'],
  ['DELETE', `/api/moderation/users/${ids.chatter}/mute`, undefined, 'mod'],
  ...[undefined, {}, { hours: 0 }, { hours: 169 }, { hours: '1' }, { hours: 1 }].map((b) => ['POST', `/api/moderation/users/${ids.chatter}/ban`, b, 'mod']),
  ['DELETE', `/api/moderation/users/${ids.chatter}/ban`, undefined, 'mod'],
  ...[undefined, {}, { seconds: -1 }, { seconds: 301 }, { seconds: '5' }, { seconds: 0 }].map((b) => ['PUT', '/api/moderation/matches/demo/slow', b, 'mod']),
  ['PUT', '/api/moderation/matches/nothing/slow', {}, 'mod'],
  ['GET', '/api/nothing'], ['GET', '/api/health'],
];

test('every route answers good and bad input as recorded', async () => {
  const seen = {};
  for (const [i, [method, path, body, who, type]] of CASES().entries()) {
    const shown = body === undefined ? '' : (typeof body === 'string' ? body : JSON.stringify(body)).slice(0, 90);
    // Ids of users depend on the order they signed up, which is fixed above.
    seen[`${String(i).padStart(3, '0')} ${method} ${path.slice(0, 70)} ${who ?? 'anyone'} ${shown}`.trim()] = await send(method, path, body, who, type);
  }
  if (process.env.RECORD) {
    writeFileSync(FILE, `${JSON.stringify(seen, null, 1)}\n`);
    return console.log(`recorded ${Object.keys(seen).length} cases`);
  }
  const recorded = JSON.parse(readFileSync(FILE, 'utf8'));
  const differ = Object.keys({ ...recorded, ...seen }).filter((key) => JSON.stringify(recorded[key]) !== JSON.stringify(seen[key]));
  assert.deepEqual(differ.map((key) => ({ case: key, was: recorded[key], now: seen[key] })), []);
});
