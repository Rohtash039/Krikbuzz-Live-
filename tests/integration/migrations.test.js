import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { freshDb, dropDb, sql } from '../helpers/db.js';

const url = await freshDb('migrations');
process.env.DATABASE_URL = url;
const { migrate } = await import('../../server/src/db/migrate.js');
const { pool } = await import('../../server/src/db/pool.js');

after(async () => {
  await pool.end();
  await dropDb('migrations');
});

test('upgrades a database created by the old single schema file, keeping its data', async () => {
  // The baseline migration is that old schema: apply it by hand, as an existing install has.
  await sql(url, fs.readFileSync('server/src/db/migrations/001_baseline.sql', 'utf8'));
  await sql(url, `INSERT INTO users (email, name, password_hash) VALUES ('old@test.local', 'Old', 'x:y')`);

  await migrate();

  const applied = await sql(url, 'SELECT name FROM schema_migrations ORDER BY name');
  assert.equal(applied[0].name, '001_baseline.sql');
  assert.equal(applied.length, fs.readdirSync('server/src/db/migrations').length);
  assert.equal((await sql(url, `SELECT count(*)::int AS n FROM users`))[0].n, 1);
});

test('running again changes nothing', async () => {
  const before = await sql(url, 'SELECT name, applied_at FROM schema_migrations ORDER BY name');
  await migrate();
  assert.deepEqual(await sql(url, 'SELECT name, applied_at FROM schema_migrations ORDER BY name'), before);
});
