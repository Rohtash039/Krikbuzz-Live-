import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, dropDb, sql } from '../helpers/db.js';
import { startServer } from '../helpers/server.js';

const url = await freshDb('push');
const server = await startServer(url, { SIM_ENABLED: 'false' });
after(async () => {
  await server.stop();
  await dropDb('push');
});

const endpoint = 'https://fcm.googleapis.com/fcm/send/owned-by-someone';
const keys = (auth) => ({ p256dh: 'public-key', auth });
const subscribe = (auth, token) => server.call('/api/matches/demo/push', { token, body: { endpoint, keys: keys(auth) } });
const remove = (body) => server.call('/api/matches/demo/push', { method: 'DELETE', body });
const stored = () => sql(url, `SELECT data->'keys'->>'auth' AS auth, user_id FROM push_subscriptions WHERE endpoint = $1`, [endpoint]);

test('knowing the endpoint is not enough to overwrite a subscription', async () => {
  assert.equal((await subscribe('the-owners-secret')).status, 201);
  assert.equal((await subscribe('a-guess')).status, 403);
  assert.deepEqual(await stored(), [{ auth: 'the-owners-secret', user_id: null }]);
  assert.equal((await subscribe('the-owners-secret')).status, 201, 'the owner can subscribe again');
});

test('or to remove it', async () => {
  assert.equal((await remove({ endpoint })).status, 400);
  assert.equal((await remove({ endpoint, keys: keys('a-guess') })).status, 403);
  assert.equal((await stored()).length, 1);
  assert.equal((await remove({ endpoint, keys: keys('the-owners-secret') })).status, 200);
  assert.equal((await stored()).length, 0);
  assert.equal((await remove({ endpoint, keys: keys('the-owners-secret') })).status, 200, 'removing twice is fine');
});

test('a signed-in fan\'s subscription is in their export and goes with their account', async () => {
  const { body } = await server.call('/api/auth/signup', { body: { email: 'p@krik.dev', password: 'secret123', name: 'Pia' } });
  assert.equal((await subscribe('pias-secret', body.token)).status, 201);
  assert.deepEqual(await stored(), [{ auth: 'pias-secret', user_id: body.user.id }]);
  const exported = (await server.call('/api/me/export', { token: body.token })).body;
  assert.deepEqual(exported.alerts.map((a) => [a.matchId, a.endpoint, a.events]), [['demo', endpoint, ['wicket']]]);
  await server.call('/api/me', { method: 'DELETE', token: body.token, body: { password: 'secret123' } });
  assert.equal((await stored()).length, 0);
});
