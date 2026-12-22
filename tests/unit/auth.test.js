import test from 'node:test';
import assert from 'node:assert/strict';

process.env.HASH_CONCURRENCY = '1';
process.env.HASH_QUEUE = '0';
const { checkPassword, hashPassword } = await import('../../server/src/auth.js');

test('being busy once does not break later logins for unknown emails', async () => {
  await new Promise((r) => setTimeout(r, 300)); // let start-up work finish
  const busy = hashPassword('someone-else');
  await assert.rejects(checkPassword('guess', undefined), { status: 503 });
  await busy;
  assert.equal(await checkPassword('guess', undefined), false);
});
