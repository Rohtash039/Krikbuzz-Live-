import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, dropDb } from '../helpers/db.js';

const url = await freshDb('database');
Object.assign(process.env, { DATABASE_URL: url, PG_POOL_MAX: '2', PG_STATEMENT_TIMEOUT_MS: '600' });
const { query, transaction, unlimited, writePool, closePools } = await import('../../server/src/db/pool.js');
after(async () => {
  await closePools();
  await dropDb('database');
});

test('a query cannot run for ever', async () => {
  await assert.rejects(query('SELECT pg_sleep(5)'), { code: '57014' });
});

test('work that is meant to be long can say so', async () => {
  await transaction(async (client) => {
    await unlimited(client);
    await client.query('SELECT pg_sleep(0.9)');
  });
});

test('a ball is written even while every other connection is busy', async () => {
  const slow = [query('SELECT pg_sleep(0.5)'), query('SELECT pg_sleep(0.5)')];
  const began = Date.now();
  await transaction((client) => client.query('SELECT 1'), writePool);
  assert.ok(Date.now() - began < 300, `waited ${Date.now() - began} ms`);
  await Promise.all(slow);
});
