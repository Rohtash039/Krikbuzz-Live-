import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { freshDb, dropDb, sql } from '../helpers/db.js';
import { startServer } from '../helpers/server.js';
import { buildState, applyBall } from '../../shared/scorecard.js';
import { nextBall } from '../../server/src/sim/simulator.js';

const url = await freshDb('seeds');
const env = { SIM_ENABLED: 'false' }; // balls only when the test asks for them
let server = await startServer(url, env);

after(async () => {
  await server.stop();
  await dropDb('seeds');
});

const bowl = async (count) =>
  (await server.call('/api/matches/demo/simulate', { token: await server.adminToken(), body: { count } })).body.balls;
const facts = ({ seq, ts, commentary, commentarySource, templateId, type, matchId, ...ball }) => ball;
const secretRow = async () => (await sql(url, `SELECT seed, seed_run FROM matches WHERE id = 'demo'`))[0];

test('the match secret never leaves the server', async () => {
  await bowl(20);
  const { seed, seed_run } = await secretRow();
  assert.equal(seed.length, 32);
  assert.equal(seed_run, 1);

  const socket = await new Promise((resolve, reject) => {
    const ws = new WebSocket(`${server.base.replace('http', 'ws')}/ws?matchId=demo&since=0`);
    const got = [];
    ws.on('error', reject);
    ws.on('message', (raw) => {
      got.push(raw.toString());
      if (JSON.parse(raw).type === 'ready') { ws.close(); resolve(got.join('')); }
    });
  });
  const everything = [socket, server.logs()];
  for (const path of ['/api/matches', '/api/matches/demo', '/api/matches/demo/scorecard', '/api/matches/demo/balls?since=0']) {
    everything.push(JSON.stringify((await server.call(path)).body));
  }
  for (const text of everything) {
    for (const form of [seed.toString('hex'), seed.toString('base64'), '"seed"']) assert.ok(!text.includes(form));
  }
});

test('a restart mid-match carries on with the same match', async () => {
  const { seed } = await secretRow();
  const before = (await server.call('/api/matches/demo/balls?since=0')).body.balls;
  let state = buildState(before);
  const expected = [];
  for (let i = 0; i < 12; i++) {
    expected.push(nextBall(state, {}, seed));
    state = applyBall(state, expected.at(-1));
  }

  await server.stop();
  server = await startServer(url, env);
  assert.deepEqual((await bowl(12)).map(facts), expected);
});

test('each new run gets a new secret', async () => {
  const first = await secretRow();
  for (let i = 0; i < 20 && (await secretRow()).seed_run === 1; i++) await bowl(36);
  const second = await secretRow();
  assert.equal(second.seed_run, 2);
  assert.notDeepEqual(second.seed, first.seed);
});
