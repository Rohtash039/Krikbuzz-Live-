import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, dropDb } from '../helpers/db.js';
import { startServer } from '../helpers/server.js';

const url = await freshDb('openapi');
process.env.DATABASE_URL = url;
const { MOUNTS } = await import('../../server/src/routes/index.js');
const { closePools } = await import('../../server/src/db/pool.js');
const server = await startServer(url, { SIM_ENABLED: 'false', METRICS_TOKEN: 'x' });
after(async () => {
  await server.stop();
  await closePools();
  await dropDb('openapi');
});

test('every route is described, and nothing else', async () => {
  const served = ['get /api/health', 'get /api/ready', 'get /api/openapi.json'];
  for (const [prefix, router] of MOUNTS) {
    for (const { route } of router.stack.filter((layer) => layer.route)) {
      const path = `${prefix}${route.path === '/' ? '' : route.path}`.replace(/:(\w+)/g, '{$1}');
      for (const method of Object.keys(route.methods)) served.push(`${method} ${path}`);
    }
  }
  const { body } = await server.call('/api/openapi.json');
  const described = Object.entries(body.paths).flatMap(([path, methods]) => Object.keys(methods).map((m) => `${m} ${path}`));
  assert.deepEqual(described.sort(), served.sort());
  assert.ok(served.length > 75);
});

test('it carries the shapes the server really checks', async () => {
  const { body } = await server.call('/api/openapi.json');
  assert.equal(body.openapi, '3.1.0');
  const sent = (path, method = 'post') => body.paths[path][method].requestBody.content['application/json'].schema;
  const signup = sent('/api/auth/signup');
  assert.deepEqual(signup.required.sort(), ['email', 'name', 'password']);
  assert.equal(signup.properties.password.minLength, 6);
  assert.deepEqual(sent('/api/matches/{id}/predictions').properties.bucket.enum, ['0-5', '6-10', '11+']);
  assert.equal(sent('/api/matches/{id}/chat').properties.text.maxLength, 300);
  assert.deepEqual(body.paths['/api/matches/{id}/predictions'].post.security, [{ bearer: [] }]);
  const balls = body.paths['/api/matches/{id}/balls'].get.parameters.map((p) => `${p.in} ${p.name}`);
  assert.deepEqual(balls, ['path id', 'query since', 'query limit']);
});
