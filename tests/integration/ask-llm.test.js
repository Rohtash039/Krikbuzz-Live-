import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, dropDb } from '../helpers/db.js';
import { mockLlm } from '../helpers/mock-llm.js';

let reply;
const llm = await mockLlm(() => JSON.stringify(reply));
const url = await freshDb('ask');
Object.assign(process.env, llm.env(), { DATABASE_URL: url });
const { migrate } = await import('../../server/src/db/migrate.js');
const { pool } = await import('../../server/src/db/pool.js');
const { ask } = await import('../../server/src/ai/ask/index.js');
const { nextBall } = await import('../../server/src/sim/simulator.js');
const { applyBall } = await import('../../shared/scorecard.js');
await migrate();

const balls = [];
let state = null;
for (let i = 0; i < 40; i++) {
  balls.push(nextBall(state, { run: 1 }, Buffer.alloc(32, 5)));
  state = applyBall(state, balls.at(-1));
}
const match = { state, balls };

after(async () => {
  llm.close();
  await pool.end();
  await dropDb('ask');
});

test('an unfamiliar wording is translated, and code still answers', async () => {
  reply = { intent: 'top_scorer', words: { main: 'TOP', machine: 'SCORER' } };
  const result = await ask('who is the main run machine', match);
  assert.equal(result.intent, 'top_scorer');
  assert.match(result.answer, /top scorer/);
});

test('the model cannot drop a word, answer a different query or invent a name', async () => {
  for (const [question, bad] of [
    ['score after the drinks', { intent: 'score', words: { after: 'SCORE', drinks: 'filler' } }],
    ['runs in the slog phase', { intent: 'score', words: { slog: 'OVER', phase: 'OVER' } }],
    ['how many runs did Virat get', { intent: 'player', words: { virat: 'BATTER' } }],
    ['who is the main run machine', { intent: 'partnership', words: { main: 'TOP', machine: 'SCORER' } }],
    ['who is the main run machine', { intent: 'made_up', words: {} }],
    ['who is the main run machine', 'Aarav Mehta, with 999 runs'],
  ]) {
    reply = bad;
    const result = await ask(question, match);
    assert.equal(result.answered, false, `${question} with ${JSON.stringify(bad)}`);
    assert.doesNotMatch(result.answer, /999/);
  }
});

test('a number it could not place is refused without asking the model', async () => {
  const before = llm.requests.length;
  assert.equal((await ask('runs in ball 7 of the zone', match)).answered, false);
  assert.equal(llm.requests.length, before);
});
