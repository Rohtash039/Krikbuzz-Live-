import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { freshDb, dropDb, sql } from '../helpers/db.js';
import { startServer, waitFor } from '../helpers/server.js';

const url = await freshDb('chat');
// The tests also write to the database themselves, so nothing is kept between reads.
const env = { READ_CACHE_MS: '0', SIM_ENABLED: 'false', REDIS_URL: process.env.TEST_REDIS_URL || 'redis://localhost:6380' };
const server = await startServer(url, env);
const other = await startServer(url, env);
after(async () => {
  await server.stop();
  await other.stop();
  await dropDb('chat');
});

let n = 0;
async function fan(name, role) {
  const res = await server.call('/api/auth/signup', { body: { email: `c${n++}-${Date.now()}@krik.dev`, password: 'secret123', name } });
  if (role) await sql(url, 'UPDATE users SET role = $2 WHERE id = $1', [res.body.user.id, role]);
  return { id: res.body.user.id, token: res.body.token, name };
}
const as = (who, on = server) => (method, path, body) => on.call(path, { method, token: who?.token, body });
const chat = '/api/matches/demo/chat';
/** Sends as a fan, clearing the 5-per-10s window first so tests don't trip over it. */
const say = async (who, text, extra = {}) => (await as(who)('POST', chat, { text, ...extra }));
const sent = async (who, text, extra) => {
  const res = await say(who, text, extra);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.message;
};
const history = async (who, query = '') => (await as(who)('GET', `${chat}${query}`)).body;

const events = [];
const watcher = new WebSocket(`${other.base.replace('http', 'ws')}/ws?matchId=demo`);
watcher.on('message', (raw) => events.push(JSON.parse(raw)));
await new Promise((resolve, reject) => { watcher.on('open', resolve); watcher.on('error', reject); });
after(() => watcher.close());
const seen = (predicate) => waitFor(() => events.find(predicate));

test('a reply quotes its message, and the quote goes when the message does', async () => {
  const [asha, ben] = [await fan('Asha'), await fan('Ben')];
  const first = await sent(asha, 'what a catch');
  const reply = await sent(ben, 'unbelievable', { replyTo: first.id });
  assert.deepEqual(reply.replyTo, { id: first.id, userId: asha.id, name: 'Asha', text: 'what a catch' });
  assert.equal((await say(ben, 'to nothing', { replyTo: 999999 })).status, 404);

  assert.equal((await as(ben)('DELETE', `/api/me/chat/${first.id}`)).status, 404, 'not yours');
  assert.equal((await as(asha)('DELETE', `/api/me/chat/${first.id}`)).status, 200);
  await seen((e) => e.type === 'chat_removed' && e.id === first.id);
  const messages = (await history()).messages;
  assert.ok(!messages.some((m) => m.id === first.id));
  assert.equal(messages.find((m) => m.id === reply.id).replyTo, null);
  assert.equal((await sql(url, 'SELECT text FROM chat WHERE id = $1', [first.id]))[0].text, 'what a catch', 'kept on record');
});

test('reactions are counted, can be taken back, and reach the other instance', async () => {
  const [asha, ben] = [await fan('Asha'), await fan('Ben')];
  const message = await sent(asha, 'six more');
  const path = `${chat}/${message.id}/reactions`;
  assert.equal((await as(ben)('PUT', path, { reaction: 'rocket', on: true })).status, 400);
  assert.equal((await as(null)('PUT', path, { reaction: 'fire', on: true })).status, 401);
  await as(asha)('PUT', path, { reaction: 'fire', on: true });
  await as(ben)('PUT', path, { reaction: 'fire', on: true });
  await as(ben)('PUT', path, { reaction: 'fire', on: true });
  await seen((e) => e.type === 'chat_reaction' && e.id === message.id && e.reactions.fire === 2);
  const mine = (await history(ben)).messages.find((m) => m.id === message.id);
  assert.deepEqual([mine.reactions, mine.mine], [{ fire: 2 }, ['fire']]);
  await as(ben)('PUT', path, { reaction: 'fire', on: false });
  assert.deepEqual((await history()).messages.find((m) => m.id === message.id).reactions, { fire: 1 });
});

test('older messages come a page at a time', async () => {
  const talker = await fan('Talker');
  await sql(url, `INSERT INTO chat (match_id, user_id, name, text) SELECT 'demo', $1, 'Talker', 'line ' || i FROM generate_series(1, 120) i`, [talker.id]);
  const latest = await history();
  assert.deepEqual([latest.messages.length, latest.more, latest.messages.at(-1).text], [50, true, 'line 120']);
  const older = await history(null, `?before=${latest.messages[0].id}`);
  assert.deepEqual([older.messages.length, older.messages.at(-1).text], [50, 'line 70']);
});

test('blocking hides someone\'s messages from you alone, and can be undone', async () => {
  const [asha, pest] = [await fan('Asha'), await fan('Pest')];
  const message = await sent(pest, 'buzz buzz');
  assert.equal((await as(asha)('POST', '/api/me/blocks', { userId: asha.id })).status, 400);
  assert.equal((await as(asha)('POST', '/api/me/blocks', { userId: pest.id })).status, 201);
  assert.ok(!(await history(asha)).messages.some((m) => m.id === message.id));
  assert.ok((await history()).messages.some((m) => m.id === message.id));
  assert.deepEqual((await as(asha)('GET', '/api/me/blocks')).body.blocked, [{ userId: pest.id, name: 'Pest' }]);
  await as(asha)('DELETE', `/api/me/blocks/${pest.id}`);
  assert.ok((await history(asha)).messages.some((m) => m.id === message.id));
});

test('reports queue for moderators, once per fan, and can be dismissed or acted on', async () => {
  const [asha, ben, pest, mod] = [await fan('Asha'), await fan('Ben'), await fan('Pest'), await fan('Mod', 'moderator')];
  const bad = await sent(pest, 'something unkind');
  const fine = await sent(ben, 'perfectly fine');
  const report = (who, id) => as(who)('POST', `${chat}/${id}/report`, { reason: 'abuse' });
  assert.equal((await report(asha, bad.id)).status, 201);
  assert.equal((await report(asha, bad.id)).status, 201);
  await report(ben, bad.id);
  await report(asha, fine.id);
  assert.equal((await as(asha)('GET', '/api/moderation/reports')).status, 403);
  let queue = (await as(mod)('GET', '/api/moderation/reports')).body.reports;
  assert.deepEqual(queue.map((r) => [r.message.text, r.count]), [['something unkind', 2], ['perfectly fine', 1]]);

  assert.equal((await as(mod)('POST', `/api/moderation/reports/${fine.id}/dismiss`)).status, 200);
  assert.equal((await as(mod)('DELETE', `${chat}/${bad.id}`)).status, 200);
  queue = (await as(mod)('GET', '/api/moderation/reports')).body.reports;
  assert.deepEqual(queue, []);
  const actions = (await sql(url, 'SELECT action FROM audit_log')).map((r) => r.action);
  for (const action of ['reports.list', 'report.dismiss', 'chat.remove']) assert.ok(actions.includes(action), action);
});

test('a mute stops chat and reactions everywhere, but not predictions', async () => {
  const [loud, mod] = [await fan('Loud'), await fan('Mod', 'moderator')];
  const message = await sent(loud, 'first');
  assert.equal((await as(mod)('POST', `/api/moderation/users/${loud.id}/mute`, { minutes: 10 })).status, 200);
  assert.equal((await as(loud, other)('POST', chat, { text: 'again' })).status, 403);
  assert.equal((await as(loud)('PUT', `${chat}/${message.id}/reactions`, { reaction: 'like', on: true })).status, 403);
  assert.equal((await as(loud)('POST', '/api/matches/demo/predictions', { innings: 1, over: 1, bucket: '0-5' })).status, 201);
  assert.equal((await as(mod)('DELETE', `/api/moderation/users/${loud.id}/mute`)).status, 200);
  assert.equal((await say(loud, 'thanks')).status, 201);
});

test('moderators ban fans for up to a week, never staff, and never for good', async () => {
  const [pest, mod, mate, boss] = [await fan('Pest'), await fan('Mod', 'moderator'), await fan('Mate', 'moderator'), await fan('Boss', 'admin')];
  const ban = (id, body) => as(mod)('POST', `/api/moderation/users/${id}/ban`, body);
  assert.equal((await ban(pest.id, {})).status, 400);
  assert.equal((await ban(pest.id, { hours: 169 })).status, 400);
  assert.equal((await ban(mate.id, { hours: 1 })).status, 403);
  assert.equal((await ban(boss.id, { hours: 1 })).status, 403);
  assert.equal((await as(mod)('POST', `/api/admin/users/${pest.id}/ban`, {})).status, 403);
  assert.equal((await ban(pest.id, { hours: 24 })).status, 200);
  assert.equal((await say(pest, 'hello')).status, 403);
  assert.equal((await as(mod)('DELETE', `/api/moderation/users/${pest.id}/ban`)).status, 200);
  // A permanent ban, or one longer than a moderator could give, is the admins' to lift.
  for (const until of [`'infinity'`, `now() + interval '30 days'`]) {
    await sql(url, `UPDATE users SET banned_until = ${until} WHERE id = $1`, [pest.id]);
    assert.equal((await as(mod)('DELETE', `/api/moderation/users/${pest.id}/ban`)).status, 403, until);
  }
});

test('slow mode is off until a moderator turns it on, then holds on every instance', async () => {
  const [asha, mod] = [await fan('Asha'), await fan('Mod', 'moderator')];
  assert.equal((await history()).slowSeconds, 0);
  assert.equal((await as(asha)('PUT', '/api/moderation/matches/demo/slow', { seconds: 30 })).status, 403);
  assert.equal((await as(mod)('PUT', '/api/moderation/matches/demo/slow', { seconds: 30 })).status, 200);
  await seen((e) => e.type === 'chat_settings' && e.slowSeconds === 30);
  assert.equal((await say(asha, 'one')).status, 201);
  const again = await fetch(`${other.base}${chat}`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${asha.token}` }, body: JSON.stringify({ text: 'two' }),
  });
  assert.equal(again.status, 429);
  assert.ok(Number(again.headers.get('retry-after')) > 20);
  assert.equal((await say(mod, 'staff are not slowed')).status, 201);
  assert.equal((await say(mod, 'at all')).status, 201);
  await as(mod)('PUT', '/api/moderation/matches/demo/slow', { seconds: 0 });
  assert.equal((await say(asha, 'two')).status, 201);
});

test('reports, blocks and reactions are exported and go with the account', async () => {
  const [me, them] = [await fan('Me'), await fan('Them')];
  const message = await sent(them, 'hello there');
  await as(me)('PUT', `${chat}/${message.id}/reactions`, { reaction: 'like', on: true });
  await as(me)('POST', `${chat}/${message.id}/report`, { reason: 'spam' });
  await as(me)('POST', '/api/me/blocks', { userId: them.id });
  const data = (await as(me)('GET', '/api/me/export')).body;
  assert.deepEqual([data.reactions.length, data.reports.length, data.blocked.length], [1, 1, 1]);
  await as(me)('DELETE', '/api/me', { password: 'secret123' });
  for (const [table, column] of [['chat_reactions', 'user_id'], ['chat_reports', 'reporter_id'], ['user_blocks', 'blocker_id']]) {
    assert.equal((await sql(url, `SELECT count(*)::int AS n FROM ${table} WHERE ${column} = $1`, [me.id]))[0].n, 0, table);
  }
});

test('a mute is in the fan\'s own export', async () => {
  const [me, mod] = [await fan('Muted'), await fan('Mod', 'moderator')];
  await as(mod)('POST', `/api/moderation/users/${me.id}/mute`, { minutes: 5 });
  assert.ok((await as(me)('GET', '/api/me/export')).body.account.mutedUntil);
});

test('each match starts with an empty chat, and the old messages stay on record', async () => {
  const [asha, ben, boss] = [await fan('Asha'), await fan('Ben'), await fan('Boss', 'admin')];
  const old = await sent(asha, 'that was some finish');
  assert.equal(old.run, 1);

  let run = 1;
  for (let i = 0; i < 30 && run === 1; i++) run = (await as(boss)('POST', '/api/matches/demo/simulate', { count: 36 })).body.balls.at(-1).run;
  assert.equal(run, 2, 'the next match has started');

  assert.deepEqual(await history(), { messages: [], more: false, slowSeconds: 0 });
  assert.deepEqual((await history(asha, `?before=${old.id + 1}`)).messages, [], 'nor by paging back');
  assert.deepEqual((await as(asha)('GET', '/api/matches/demo/catch-up')).body.messages, []);
  assert.equal((await say(ben, 'replying to last game', { replyTo: old.id })).status, 404);

  const fresh = await sent(ben, 'new game');
  assert.equal(fresh.run, 2);
  assert.deepEqual((await history()).messages.map((m) => [m.id, m.run]), [[fresh.id, 2]]);
  // Still there for the record, and still reportable by someone who was reading it as the match turned over.
  assert.equal((await as(ben)('POST', `${chat}/${old.id}/report`, { reason: 'spam' })).status, 201);
  assert.equal((await sql(url, 'SELECT run FROM chat WHERE id = $1', [old.id]))[0].run, 1);
});
