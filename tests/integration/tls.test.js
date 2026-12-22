// A throwaway Postgres with its own certificate authority, reached through 127.0.0.2 so the
// app treats it as a hosted database. Needs Docker and openssl (Git for Windows has one).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const NAME = 'krik_tls_test';
const openssl = ['openssl', 'C:/Program Files/Git/usr/bin/openssl.exe'].find((bin) => {
  try { execFileSync(bin, ['version'], { stdio: 'ignore' }); return true; } catch { return false; }
});
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'krik-tls-'));
const file = (name) => path.join(dir, name);
const ssl = (...args) => execFileSync(openssl, args, { stdio: 'ignore', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });

function authority(name) {
  ssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', `/CN=${name}`,
    '-keyout', file(`${name}.key`), '-out', file(`${name}.crt`));
}

async function start() {
  authority('right-ca');
  authority('wrong-ca');
  fs.writeFileSync(file('ext.cnf'), 'subjectAltName=IP:127.0.0.2,DNS:localhost\n');
  ssl('req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=db', '-keyout', file('server.key'), '-out', file('server.csr'));
  ssl('x509', '-req', '-in', file('server.csr'), '-CA', file('right-ca.crt'), '-CAkey', file('right-ca.key'),
    '-CAcreateserial', '-days', '2', '-extfile', file('ext.cnf'), '-out', file('server.crt'));
  try { docker('rm', '-f', NAME); } catch { /* not running */ }
  // The key must be private to postgres, which a mounted Windows folder can't be: copy it in.
  docker('run', '-d', '--name', NAME, '-p', '5444:5432', '-e', 'POSTGRES_PASSWORD=pw', '-v', `${dir}:/certs:ro`,
    '--entrypoint', 'sh', 'postgres:17-alpine', '-c',
    'cp /certs/server.crt /certs/server.key /var/lib/postgresql/ && cd /var/lib/postgresql && chown postgres server.* '
    + '&& chmod 600 server.key && exec docker-entrypoint.sh postgres -c ssl=on '
    + '-c ssl_cert_file=/var/lib/postgresql/server.crt -c ssl_key_file=/var/lib/postgresql/server.key');
  for (let i = 0; i < 60; i++) {
    try {
      docker('exec', NAME, 'pg_isready', '-h', '127.0.0.1');
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  throw new Error('TLS postgres did not start');
}

/** Connects the way the app does. Returns 'encrypted', or the error. */
function connect(env, query = '') {
  const code = `const { pool } = await import('./server/src/db/pool.js');
    try {
      const { rows } = await pool.query('SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()');
      console.log(rows[0].ssl ? 'encrypted' : 'plain');
    } catch (err) { console.log('error: ' + err.message); }
    await pool.end();`;
  return execFileSync(process.execPath, ['--input-type=module', '-e', code], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    env: {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
      DATABASE_URL: `postgres://postgres:pw@127.0.0.2:5444/postgres${query}`, ...env,
    },
  }).trim();
}

const skip = !openssl && 'openssl not found';

test('certificate verification for a hosted database', { skip }, async (t) => {
  await start();
  const pem = fs.readFileSync(file('right-ca.crt'), 'utf8');

  await t.test('an unknown certificate is refused by default', () => {
    assert.match(connect({}), /self[- ]signed|unable to verify/i);
  });
  await t.test('the right authority is accepted, as a PEM, an escaped PEM or a file', () => {
    assert.equal(connect({ DATABASE_CA: pem }), 'encrypted');
    assert.equal(connect({ DATABASE_CA: pem.replace(/\n/g, '\\n') }), 'encrypted');
    assert.equal(connect({ DATABASE_CA: file('right-ca.crt') }), 'encrypted');
  });
  await t.test('the wrong authority is refused', () => {
    assert.match(connect({ DATABASE_CA: fs.readFileSync(file('wrong-ca.crt'), 'utf8') }), /^error:/);
  });
  await t.test('sslmode in the URL cannot switch any of this off', () => {
    assert.equal(connect({ DATABASE_CA: pem }, '?sslmode=disable'), 'encrypted');
    assert.match(connect({}, '?sslmode=no-verify'), /^error:/);
  });
  await t.test('there is an explicit opt-out', () => {
    assert.equal(connect({ DATABASE_TLS_INSECURE: 'true' }), 'encrypted');
  });
});

after(() => {
  try { docker('rm', '-f', NAME); } catch { /* never started */ }
  fs.rmSync(dir, { recursive: true, force: true });
});
