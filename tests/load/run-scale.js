// Runs scale.js against a server container held to a given size, and records its CPU and memory.
// Needs Docker and the compose Postgres. Build the image first:
//   docker build -t krik-load:after .
//   node tests/load/run-scale.js --image krik-load:after --cpus 1 --clients 50,1000,5000
// Uses only its own database (krik_load_test) and containers (krik-load-*).
import { execFile, execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';

const { values: options } = parseArgs({
  options: {
    image: { type: 'string', default: 'krik-load:after' },
    cpus: { type: 'string', default: '1' },
    memory: { type: 'string', default: '512m' },
    clients: { type: 'string', default: '50,1000,5000' },
    out: { type: 'string' }, // append each result as a line of JSON
    profile: { type: 'string' }, // folder to receive a CPU profile of the server
    'server-env': { type: 'string', multiple: true, default: [] }, // e.g. WS_MAX_CONNECTIONS=500
    env: { type: 'string', multiple: true, default: [] }, // passed to the generator, e.g. PROTOCOL=2
  },
});

const NETWORK = 'krickbuzz_default';
const DB = 'krik_load_test';
const PORT = 3999;
const ADMIN = { email: 'admin@load.test', password: 'load-admin-pass' };
const tests = fileURLToPath(new URL('..', import.meta.url)).replace(/\\/g, '/').replace(/\/$/, '');
const run = promisify(execFile);
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const psql = (sql) => docker('exec', 'krickbuzz-postgres-1', 'psql', '-U', 'krik', '-d', 'krik', '-qc', sql);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const remove = (name) => { try { docker('rm', '-f', name); } catch { /* not there */ } };

const post = async (path, body, token) => (await fetch(`http://127.0.0.1:${PORT}${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
  body: JSON.stringify(body),
})).json();

async function server() {
  remove('krik-load-server');
  psql(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
  psql(`CREATE DATABASE ${DB}`);
  const settings = {
    DATABASE_URL: `postgres://krik:krik@postgres:5432/${DB}`,
    JWT_SECRET: 'load-test-only',
    ADMIN_EMAIL: ADMIN.email,
    ADMIN_PASSWORD: ADMIN.password,
    COMMENTARY_WARMUP: 'false',
    // Every fan comes from one address here; the per-address limits are not what is measured.
    LIMIT_WS_OPEN_PER_IP: '100000',
    LIMIT_WS_NEW_PER_IP: '100000',
    WS_MAX_CONNECTIONS: '100000',
    ...(options.profile && { NODE_OPTIONS: '--cpu-prof --cpu-prof-dir=/tmp/profile' }),
  };
  Object.assign(settings, Object.fromEntries(options['server-env'].map((e) => e.split('='))));
  docker('run', '-d', '--name', 'krik-load-server', '--network', NETWORK, '--memory', options.memory,
    '--ulimit', 'nofile=100000:100000', '-p', `127.0.0.1:${PORT}:3000`,
    ...Object.entries(settings).flatMap(([k, v]) => ['-e', `${k}=${v}`]), options.image);
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${PORT}/api/health`)).ok) break;
    } catch { /* starting */ }
    if (i > 100) throw new Error(docker('logs', 'krik-load-server'));
    await sleep(300);
  }
  // Some history first, so that replays are as long as they get. Full speed for this part only.
  const { token } = await post('/api/auth/login', ADMIN);
  for (let i = 0; i < 28; i++) await post('/api/matches/demo/simulate', { count: 36 }, token);
  docker('update', '--cpus', options.cpus, 'krik-load-server');
}

/** Samples the server's CPU (percent of one core) and memory until stopped. */
function watch() {
  const samples = [];
  let going = true;
  const done = (async () => {
    while (going) {
      try {
        const { stdout } = await run('docker', ['stats', '--no-stream', '--format', '{{.CPUPerc}}|{{.MemUsage}}', 'krik-load-server']);
        const [cpu, memory] = stdout.trim().split('|');
        const [, value, unit] = /([\d.]+)(\w+)/.exec(memory);
        samples.push({ cpu: parseFloat(cpu), mb: Number(value) * (unit === 'GiB' ? 1024 : unit === 'KiB' ? 1 / 1024 : 1) });
      } catch { /* the server died: the run will say so */ }
    }
  })();
  return async () => {
    going = false;
    await done;
    const of = (key) => samples.map((s) => s[key]);
    return samples.length ? {
      cpuMeanPct: Math.round(of('cpu').reduce((a, b) => a + b, 0) / samples.length),
      cpuMaxPct: Math.round(Math.max(...of('cpu'))),
      memoryMaxMb: Math.round(Math.max(...of('mb'))),
    } : {};
  };
}

for (const clients of options.clients.split(',').map(Number)) {
  console.log(`--- ${options.image}, ${options.cpus} CPU, ${options.memory}, ${clients} fans`);
  await server();
  const stop = watch();
  let line;
  try {
    remove('krik-load-gen');
    const { stdout, stderr } = await run('docker', ['run', '--rm', '--name', 'krik-load-gen', '--network', NETWORK,
      '--ulimit', 'nofile=100000:100000', '-v', `${tests}:/app/tests:ro`,
      '-e', 'BASE=http://krik-load-server:3000', '-e', `CLIENTS=${clients}`,
      ...options.env.flatMap((e) => ['-e', e]), options.image, 'node', 'tests/load/scale.js'],
    { maxBuffer: 1e8, timeout: 15 * 60_000 });
    process.stdout.write(stderr);
    line = JSON.parse(stdout.trim().split('\n').at(-1));
  } catch (err) {
    line = { clients, failed: String(err.message).slice(0, 500) };
  }
  Object.assign(line, { image: options.image, cpus: options.cpus, memory: options.memory, server: await stop() });
  const state = docker('inspect', '-f', '{{.State.Status}} oom={{.State.OOMKilled}}', 'krik-load-server').trim();
  line.serverState = state;
  line.serverErrors = docker('logs', 'krik-load-server').split('\n').filter((l) => /error/i.test(l)).length;
  console.log(JSON.stringify(line, null, 1));
  if (options.out) appendFileSync(options.out, `${JSON.stringify(line)}\n`);
  if (options.profile) { // written as the server shuts down
    docker('stop', '-t', '30', 'krik-load-server');
    docker('cp', 'krik-load-server:/tmp/profile/.', options.profile);
  }
  remove('krik-load-server');
}
psql(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
