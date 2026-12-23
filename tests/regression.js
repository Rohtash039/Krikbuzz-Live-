// The whole contract against a real server, in one command: the contract tests, 50 clients
// live and then replaying a long history, and two instances through Redis.
// Needs Postgres and Redis (`docker compose up -d`). Uses only throwaway databases.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { freshDb, dropDb, sql } from './helpers/db.js';
import { startServer, ADMIN } from './helpers/server.js';

const root = fileURLToPath(new URL('..', import.meta.url));
let failed = false;

function run(title, args, env, keep) {
  console.log(`--- ${title}`);
  let out;
  try {
    out = execFileSync(process.execPath, args, { cwd: root, env: { ...process.env, ...env }, encoding: 'utf8', stdio: 'pipe' });
  } catch (e) {
    out = `${e.stdout}\n${e.stderr}\nEXIT ${e.status}`;
    failed = true;
  }
  console.log(keep ? out.split('\n').filter((line) => keep.test(line)).join('\n') : out.trim());
}

const url = await freshDb('regression');
const server = await startServer(url);
const env = { BASE_URL: server.base, ADMIN_EMAIL: ADMIN.email, ADMIN_PASSWORD: ADMIN.password };
try {
  run('contract', ['--test', '--test-concurrency=1', 'tests/contract/api.test.js'], env, /✖|^ℹ (pass|fail|skip)|EXIT/);
  run('50 clients, live', ['tests/load/fifty-clients.js'], { ...env, SECONDS: '30' });
  const token = await server.adminToken();
  for (let i = 0; i < 28; i++) await server.call('/api/matches/demo/simulate', { token, body: { count: 36 } });
  const { balls } = (await server.call('/api/matches/demo/balls?since=0')).body;
  run(`50 clients, each replaying ${balls.length} balls (${Math.round(JSON.stringify(balls).length / 1024)} KB)`,
    ['tests/load/fifty-clients.js'], { ...env, SECONDS: '30', SINCE: '0' });
  console.log('commentary sources:', await sql(url, "SELECT data->>'commentarySource' AS source, count(*)::int AS n FROM balls GROUP BY 1"));
  const errors = server.logs().split('\n').filter((line) => /error|rejected|unhandled/i.test(line));
  console.log('server errors:', errors.length ? errors.join('\n') : 'none');
} finally {
  await server.stop();
  await dropDb('regression');
}

const shared = await freshDb('scale');
const instances = [];
try {
  for (let i = 0; i < 2; i++) instances.push(await startServer(shared, { REDIS_URL: process.env.TEST_REDIS_URL || 'redis://localhost:6380' }));
  run('two instances through Redis', ['tests/load/two-instances.js'], { A_URL: instances[0].base, B_URL: instances[1].base });
} finally {
  for (const instance of instances) await instance.stop();
  await dropDb('scale');
}

console.log(failed ? '\nREGRESSION FAILED' : '\nREGRESSION PASSED');
process.exit(failed ? 1 : 0);
