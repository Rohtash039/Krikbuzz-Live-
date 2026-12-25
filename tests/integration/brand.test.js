import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshDb, dropDb, sql } from '../helpers/db.js';
import { startServer } from '../helpers/server.js';
import { COMPETITION } from '../../shared/brand.js';

const root = fileURLToPath(new URL('../..', import.meta.url));
const out = mkdtempSync(join(tmpdir(), 'krik-brand-'));
after(() => rmSync(out, { recursive: true, force: true }));

const filesIn = (dir) => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? filesIn(path) : [path];
});

test('a build under another name carries the old one nowhere', () => {
  execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--config', 'client/vite.config.js'], {
    cwd: root, stdio: 'pipe',
    env: { ...process.env, CLIENT_DIST: out, BRAND_FILE: join(root, 'tests/data/other-brand.js') },
  });
  const text = filesIn(out).filter((f) => /\.(html|js|css|webmanifest|json)$/.test(f));
  const old = text.filter((f) => /krik ?buzz|क्रिकबज़|#c3f53c|__(SITE_NAME|DESCRIPTION|BACKGROUND|SLUG|VERSION|PRECACHE)__/i.test(readFileSync(f, 'utf8')));
  assert.deepEqual(old.map((f) => f.slice(out.length + 1)), []);
  const all = text.map((f) => readFileSync(f, 'utf8')).join('\n');
  for (const expected of ['Zorblat Live', 'ज़ोरब्लैट', '#ff00aa', 'zorblat-']) assert.ok(all.includes(expected), expected);
  assert.equal(JSON.parse(readFileSync(join(out, 'manifest.webmanifest'), 'utf8')).short_name, 'Zorblat');
});

test('only the brand file writes the name out', () => {
  // Internal names that renaming leaves alone: the Redis channel, and history that must not change.
  const allowed = ['shared/brand.js', 'server/src/realtime/bus.js', 'server/src/db/migrations/001_baseline.sql'];
  const source = ['shared', 'server/src', 'client/src'].flatMap((dir) => filesIn(join(root, dir)));
  const named = source.filter((f) => /krikbuzz|क्रिकबज़/i.test(readFileSync(f, 'utf8')))
    .map((f) => f.slice(root.length).replace(/\\/g, '/').replace(/^\//, ''));
  assert.deepEqual(named.filter((f) => !allowed.includes(f)), []);
});

test('the stored names follow the brand at startup', async () => {
  const url = await freshDb('brand');
  try {
    let server = await startServer(url, { SIM_ENABLED: 'false' });
    await server.stop();
    await sql(url, `UPDATE matches SET name = 'Old Name T20' WHERE id = 'demo'`);
    await sql(url, `INSERT INTO tournaments (name, season) VALUES ('Old Name T20', 1)`);
    await sql(url, `INSERT INTO tournaments (name) VALUES ('Village Cup')`);
    server = await startServer(url, { SIM_ENABLED: 'false' });
    await server.stop();
    assert.equal((await sql(url, `SELECT name FROM matches WHERE id = 'demo'`))[0].name, COMPETITION);
    assert.deepEqual((await sql(url, 'SELECT name FROM tournaments ORDER BY id')).map((r) => r.name), [COMPETITION, 'Village Cup']);
  } finally {
    await dropDb('brand');
  }
});
