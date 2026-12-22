import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { freshDb, dropDb, sql } from '../helpers/db.js';

const url = await freshDb('admin');
Object.assign(process.env, {
  DATABASE_URL: url, ADMIN_EMAIL: 'boss@test.local', ADMIN_PASSWORD: 'first-password',
});
const { migrate } = await import('../../server/src/db/migrate.js');
const { pool } = await import('../../server/src/db/pool.js');
const { seedAdmin, hashPassword, verifyPassword } = await import('../../server/src/auth.js');
await migrate();

after(async () => {
  await pool.end();
  await dropDb('admin');
});

const boss = async () => (await sql(url, `SELECT role, password_hash FROM users WHERE email = 'boss@test.local'`))[0];

test('creates the admin when missing', async () => {
  await seedAdmin();
  assert.equal((await boss()).role, 'admin');
  assert.equal(await verifyPassword('first-password', (await boss()).password_hash), true);
});

test('a later boot never overwrites a changed password or role', async () => {
  await sql(url, `UPDATE users SET password_hash = $1, role = 'fan' WHERE email = 'boss@test.local'`,
    [await hashPassword('changed-by-hand')]);
  await seedAdmin();
  assert.equal(await verifyPassword('changed-by-hand', (await boss()).password_hash), true);
  assert.equal((await boss()).role, 'fan');
});

test('the reset command sets password and role, without printing the password', async () => {
  const output = execFileSync(process.execPath, ['scripts/reset-admin.js'], {
    env: { ...process.env, ADMIN_PASSWORD: 'brand-new-password' }, encoding: 'utf8',
  });
  assert.match(output, /boss@test\.local/);
  assert.match(output, /it_admin_test/, 'says which database it changed');
  assert.doesNotMatch(output, /brand-new-password/);
  assert.equal((await boss()).role, 'admin');
  assert.equal(await verifyPassword('brand-new-password', (await boss()).password_hash), true);
});

test('the reset command refuses a short password', () => {
  assert.throws(() => execFileSync(process.execPath, ['scripts/reset-admin.js'], {
    env: { ...process.env, ADMIN_PASSWORD: 'short' }, stdio: 'pipe',
  }));
});
