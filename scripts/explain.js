// How the app's own queries run on a large database. Seeds it_explain_test, turns on Postgres's
// auto_explain for that database only, drives the real endpoints, and reports each query's time
// and any full scan of a large table. Needs the compose Postgres.
//   node scripts/explain.js
import { execFileSync } from 'node:child_process';
import { freshDb, dropDb, sql, urlFor } from '../tests/helpers/db.js';
import { startServer } from '../tests/helpers/server.js';

const LARGE = ['users', 'predictions', 'chat', 'balls', 'matches', 'push_subscriptions', 'audit_log', 'board_days', 'board_totals', 'jobs'];
const url = await freshDb('explain');
const run = (text) => sql(url, text);

console.log('creating the schema and seeding (a few minutes)…');
let server = await startServer(url, { SIM_ENABLED: 'false' });
const signup = async (email) => (await server.call('/api/auth/signup', { body: { email, password: 'secret123', name: 'fan' } })).body;
const fan = await signup('heavy@krik.dev');
await server.stop();

await run(`INSERT INTO users (email, name, password_hash)
  SELECT 'u' || i || '@krik.dev', 'fan ' || i, 'x' FROM generate_series(1, 20000) i`);
// 25 picks each over 60 days: 500,000.
await run(`INSERT INTO predictions (user_id, match_id, run, innings, over, bucket, status, points, actual, scored_at, created_at)
  SELECT u.id, 'demo', 1 + (g / 20), 1 + (g % 2), 1 + (g % 20), '6-10', 'scored', (ARRAY[0,3,10])[1 + (u.id + g) % 3], 7,
         now() - ((u.id + g * 7) % 60) * interval '1 day', now()
    FROM users u CROSS JOIN generate_series(0, 24) g`);
await run(`INSERT INTO chat (match_id, user_id, name, text)
  SELECT 'demo', (SELECT min(id) FROM users) + (i % 20000), 'fan', 'message ' || i FROM generate_series(1, 200000) i`);
await run(`INSERT INTO chat_reports (message_id, reporter_id, reason)
  SELECT id, (SELECT min(id) FROM users), 'spam' FROM chat WHERE id % 1000 = 0`);
await run(`INSERT INTO matches (id, name, status, channel_id, run, completed_at, team_a_id, team_b_id, result)
  SELECT 'demo-' || i, 'Old ' || i, 'completed', 'demo', i, now() - i * interval '10 minutes',
         (SELECT min(id) FROM teams), (SELECT max(id) FROM teams), 'Tied' FROM generate_series(100, 5000) i`);
await run(`INSERT INTO push_subscriptions (endpoint, data, events, match_id)
  SELECT 'https://fcm.googleapis.com/fcm/send/' || i, '{}', ARRAY['wicket'], 'demo' FROM generate_series(1, 20000) i`);
await run(`INSERT INTO audit_log (actor_id, actor_role, action) SELECT ${fan.user.id}, 'admin', 'x' FROM generate_series(1, 50000)`);
await run(`INSERT INTO jobs (kind, payload, status) SELECT 'nothing', '{}', 'failed' FROM generate_series(1, 5000)`);

process.env.DATABASE_URL = url;
const { rebuild } = await import('../server/src/core/totals.js');
const { closePools } = await import('../server/src/db/pool.js');
let began = Date.now();
await rebuild();
console.log(`leaderboard rebuild of 20,000 fans and 500,000 picks: ${Math.round((Date.now() - began) / 1000)} s`);
await closePools();
const [{ id: league }] = await run(`INSERT INTO leagues (name, code, owner_id) VALUES ('Big', 'ABCDEFGH', ${fan.user.id}) RETURNING id`);
await run(`INSERT INTO league_members (league_id, user_id) SELECT ${league}, id FROM users ORDER BY id LIMIT 200`);
await run('ANALYZE');

const settings = {
  session_preload_libraries: 'auto_explain', 'auto_explain.log_min_duration': '0', 'auto_explain.log_analyze': 'on',
  'auto_explain.log_nested_statements': 'on',
};
for (const [key, value] of Object.entries(settings)) await run(`ALTER DATABASE it_explain_test SET ${key} = '${value}'`);

server = await startServer(url, { SIM_ENABLED: 'false', READ_CACHE_MS: '0' });
const since = new Date().toISOString();
const admin = await server.adminToken();
const login = (await server.call('/api/auth/login', { body: { email: 'heavy@krik.dev', password: 'secret123' } })).body;
const get = (path, token = login.token) => server.call(path, { token });
const post = (path, body, token = login.token) => server.call(path, { token, body });

for (let i = 0; i < 8; i++) await post('/api/matches/demo/predictions', { innings: 1, over: 1 + i, bucket: '6-10' });
for (let i = 0; i < 3; i++) await post('/api/matches/demo/simulate', { count: 12 }, admin);
for (const path of ['/api/matches', '/api/matches/demo/scorecard', '/api/matches/demo-200', '/api/matches/demo-200/scorecard',
  '/api/matches/demo/leaderboard', '/api/matches/demo/leaderboard?period=week', '/api/matches/demo/leaderboard?period=match',
  '/api/matches/demo/chat', '/api/matches/demo/summaries', '/api/matches/demo/predictions', '/api/me/stats',
  '/api/me/predictions', '/api/me/export', `/api/leagues/${league}`, '/api/leagues', '/api/teams/1', '/api/players/1',
  '/api/tournaments', '/api/moderation/reports']) {
  const res = await get(path, path.startsWith('/api/moderation') ? admin : login.token);
  if (res.status !== 200) console.log(`${path} answered ${res.status}`);
}
await get('/api/admin/audit', admin);
await get('/api/admin/jobs', admin);
await server.stop();

const log = execFileSync('docker', ['logs', 'krickbuzz-postgres-1', '--since', since], { encoding: 'utf8', maxBuffer: 1e9, stdio: ['ignore', 'pipe', 'pipe'] });
const stderr = execFileSync('docker', ['logs', 'krickbuzz-postgres-1', '--since', since], { encoding: 'utf8', maxBuffer: 1e9, stdio: ['ignore', 'ignore', 'pipe'] }) ?? '';
const queries = new Map();
for (const entry of `${log}\n${stderr}`.split(/(?=^\d{4}-\d\d-\d\d [\d:.]+ \w+ \[\d+\] )/m)) {
  const found = /duration: ([\d.]+) ms {2}plan:\s+Query Text: ([\s\S]*?)\n\s*((?:[A-Z][\w ]+?)\s+\(cost=[\s\S]*)/.exec(entry);
  if (!found) continue;
  const [, ms, text, plan] = found;
  const name = text.replace(/\s+/g, ' ').trim().slice(0, 100);
  const scans = [...plan.matchAll(/Seq Scan on (\w+).*?actual time=[\d.]+\.\.[\d.]+ rows=([\d.]+)/g)]
    .filter((m) => LARGE.includes(m[1])).map((m) => m[1]);
  const seen = queries.get(name);
  if (!seen || seen.ms < Number(ms)) queries.set(name, { ms: Number(ms), scans: [...new Set(scans)].join(' '), plan });
}
const slow = [...queries].sort((a, b) => b[1].ms - a[1].ms);
console.log(`\n${slow.length} different queries. Slowest, and any that read a whole large table:\n`);
for (const [name, q] of slow.filter(([, q], i) => i < 12 || q.scans)) console.log(`${q.ms.toFixed(1).padStart(8)} ms  ${q.scans ? `[full scan: ${q.scans}] ` : ''}${name}`);
if (process.env.PLANS) for (const [name, q] of slow.filter(([, q]) => q.scans || q.ms > 20)) console.log(`\n### ${name}\n${q.plan}`);
await dropDb('explain');
console.log(`\ndone (${urlFor('it_explain_test')} dropped)`);
