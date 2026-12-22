import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { freshDb, dropDb, sql } from '../helpers/db.js';
import { startServer, waitFor } from '../helpers/server.js';
import { mockLlm } from '../helpers/mock-llm.js';

const NAMES = (s) => (s.includes('{fielder}') ? '{fielder} holds it, {batter} is out.' : null);

// Templates: a few good lines and some that must be rejected. Wickets: a line from the facts.
let batch = 0;
const llm = await mockLlm(({ system, user }) => {
  const facts = JSON.parse(user);
  // The proofreading pass: drop anything it is told is broken.
  if (system.includes('sub-editor')) {
    return JSON.stringify({ reject: JSON.parse(user).flatMap((line, i) => (line.includes('just now') ? [i] : [])) });
  }
  if (system.includes('templates')) {
    const n = batch++;
    const wicket = facts.outcome.startsWith('wicket');
    return JSON.stringify([
      wicket ? '{batter} is out, a wicket for {bowler}.' : 'Fine work from {bowler} to {batter}.',
      wicket ? `A big wicket for {bowler}${' now'.repeat(n % 3)}.` : `{bowler} and {batter} in a steady contest${' here'.repeat(n % 3)}.`,
      NAMES(system) ?? 'Virat Kohli applauds {batter}.',
      '{batter} flicks it to fine leg.',
    ]);
  }
  // A run-out is not the bowler's wicket, so the facts carry no bowler and the line names none.
  return facts.bowler ? `Out! ${facts.batter} departs, a wicket for ${facts.bowler}.` : `Out! ${facts.batter} departs.`;
});

const url = await freshDb('commentary');
Object.assign(process.env, llm.env(), { DATABASE_URL: url, LLM_TEMPLATE_DAILY_CAP: '3' });
const { migrate } = await import('../../server/src/db/migrate.js');
const { pool } = await import('../../server/src/db/pool.js');
const { loadTemplates, generateTemplates, decorate } = await import('../../server/src/ai/commentary.js');
await migrate();

let server;
after(async () => {
  await server?.stop();
  llm.close();
  await pool.end();
  await dropDb('commentary');
});

const usage = async (task) => (await sql(url, 'SELECT calls, rejected FROM llm_usage WHERE task = $1', [task]))[0];

test('generation stores only valid templates and stops at the daily cap', async () => {
  await generateTemplates({ pauseMs: 0, log: () => {} });
  const stored = (await sql(url, 'SELECT text FROM commentary_templates')).map((r) => r.text);
  assert.ok(stored.length >= 2); // three calls: write, proofread, write; the last batch is not stored
  assert.ok(stored.every((t) => !/Kohli|fine leg/.test(t)));
  const { calls, rejected } = await usage('template');
  assert.equal(calls, 3);
  assert.ok(rejected >= 3);

  await generateTemplates({ pauseMs: 0, log: () => {} });
  assert.equal(llm.requests.length, 3, 'a restart does not spend more today');
});

test('balls then use the stored templates and say so', async () => {
  await loadTemplates();
  const ball = {
    runs: 0, extras: 0, total: 0, extraType: null, wicket: null,
    striker: 'Aarav Mehta', nonStriker: 'Kabir Rane', bowler: 'Sanjay Varma',
  };
  decorate(ball);
  assert.equal(ball.commentarySource, 'ai_template');
  assert.match(ball.templateId, /^a:\d+$/);
  assert.match(ball.commentary, /Aarav Mehta|Sanjay Varma/);
});

test('a rate limit pauses generation instead of ending it, and stats add up', async () => {
  await sql(url, 'DELETE FROM commentary_templates');
  await sql(url, 'DELETE FROM llm_usage');
  await loadTemplates();
  const original = llm.reply;
  let calls = 0;
  llm.reply = (request) => (++calls === 1 ? { status: 429, retryAfter: 1 } : original(request));
  const stats = await generateTemplates({ pauseMs: 0, backoffMs: 1100, log: () => {} });
  llm.reply = original;
  assert.ok(stats.added >= 2, 'carried on after the 429');
  assert.ok(stats.rejected.length >= 2);
  assert.ok(stats.rejected.every((r) => r.key && r.text && r.problem));
  assert.match(stats.stopped, /cap/);
});

test('a second look drops lines the rules cannot judge', async () => {
  await sql(url, 'DELETE FROM commentary_templates');
  await sql(url, 'DELETE FROM llm_usage');
  await loadTemplates();
  const original = llm.reply;
  // The cap is 3 calls, so only the first batch can be proofread and stored.
  llm.reply = (request) => (request.system.includes('sub-editor') ? original(request)
    : JSON.stringify(['{batter} is quiet from {bowler} just now.', 'No run from {bowler} to {batter}.']));
  const stats = await generateTemplates({ pauseMs: 0, log: () => {}, outcomes: ['dot'] });
  llm.reply = original;
  const stored = (await sql(url, 'SELECT text FROM commentary_templates')).map((r) => r.text);
  assert.deepEqual(stored, ['No run from {bowler} to {batter}.']);
  assert.ok(stats.rejected.some((r) => r.problem === 'proofreader'));
});

test('wickets get a live line while watched, and only wickets', async () => {
  server = await startServer(url, { ...llm.env(), SIM_ENABLED: 'true', TICK_MS: '2900', LLM_WICKET_DAILY_CAP: '2' });
  const token = await server.adminToken();
  const simulate = async (body) => (await server.call('/api/matches/demo/simulate', { token, body })).body.balls;
  const wicketCalls = () => llm.requests.filter((r) => r.system.startsWith('You are a cricket commentator')).length;

  await simulate({ wicket: true });
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(wicketCalls(), 0, 'nobody watching');

  const messages = [];
  const ws = new WebSocket(`${server.base.replace('http', 'ws')}/ws?matchId=demo`);
  ws.on('message', (raw) => messages.push(JSON.parse(raw)));
  await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });

  const [ball] = await simulate({ wicket: true });
  assert.notEqual(ball.commentarySource, 'ai_live', 'the feed does not wait for the LLM');
  const line = await waitFor(() => messages.find((m) => m.type === 'commentary' && m.ballSeq === ball.seq));
  assert.equal(line.source, 'ai_live');
  assert.match(line.text, /departs/);
  const stored = await waitFor(async () => {
    const { body } = await server.call(`/api/matches/demo/balls?since=${ball.seq - 1}`);
    return body.balls[0].commentarySource === 'ai_live' && body.balls[0];
  });
  assert.equal(stored.commentary, line.text);

  for (let i = 0; i < 4; i++) {
    await simulate({ wicket: true });
    await new Promise((r) => setTimeout(r, 700));
  }
  assert.equal(wicketCalls(), 2, 'stops at the daily cap');
  const sources = (await server.call('/api/matches/demo/balls?since=0')).body.balls.map((b) => b.commentarySource);
  assert.ok(sources.every((s) => ['ai_live', 'ai_template', 'builtin'].includes(s)));
  ws.close();
});
