import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { freshDb, dropDb, sql } from '../helpers/db.js';
import { startServer, waitFor } from '../helpers/server.js';
import { mockLlm } from '../helpers/mock-llm.js';

// Rewording by echoing: the original highlights are always acceptable text.
const llm = await mockLlm(({ system, user }) => (system.includes('highlight') ? user : '[]'));
const url = await freshDb('summaries');
const server = await startServer(url, { ...llm.env(), TICK_MS: '2900' });
const asked = () => llm.requests.filter((r) => r.system.includes('highlight')).length;

after(async () => {
  await server.stop();
  llm.close();
  await dropDb('summaries');
});

const summaries = async () => (await server.call('/api/matches/demo/summaries')).body.summaries;
const innings = async () => (await server.call('/api/matches/demo/scorecard')).body.state?.innings ?? [];

async function finishInnings(number) {
  const token = await server.adminToken();
  for (let i = 0; i < 40; i++) {
    const current = await innings();
    if (current[number - 1]?.complete || current.length > number) return;
    await server.call('/api/matches/demo/simulate', { token, body: { count: 6 } });
  }
}

test('nobody watching: the template summary is saved and the LLM is not called', async () => {
  await finishInnings(1);
  await waitFor(async () => (await sql(url, 'SELECT count(*)::int AS n FROM summaries'))[0].n === 1);
  await new Promise((r) => setTimeout(r, 800));
  assert.equal(asked(), 0);
});

test('the first person to open it gets it at once, and the AI version is made then', async () => {
  const [first] = await summaries();
  assert.equal(first.source, 'template');
  assert.equal(first.highlights.length, 3);
  await waitFor(async () => (await summaries())[0].source === 'ai');
  await Promise.all([summaries(), summaries(), summaries()]);
  assert.equal(asked(), 1, 'cached after the first time');
  const [{ calls }] = await sql(url, `SELECT calls FROM llm_usage WHERE task = 'summary'`);
  assert.equal(calls, 1);
  assert.deepEqual(Object.keys((await summaries())[0]).sort(), ['headline', 'highlights', 'innings', 'run', 'source', 'team']);
});

test('while someone is watching it is generated as the innings ends', async () => {
  const ws = new WebSocket(`${server.base.replace('http', 'ws')}/ws?matchId=demo`);
  await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });
  await finishInnings(2);
  // At least one more: finishing an innings may also run into the next match's.
  await waitFor(() => asked() >= 2);
  ws.close();
});
