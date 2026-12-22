import test from 'node:test';
import assert from 'node:assert/strict';
import { bucketFor, pointsFor } from '../../shared/buckets.js';
import { memoryLimiter } from '../../server/src/core/ratelimit.js';
import { openOver } from '../../server/src/core/predictions.js';
import { blocklisted } from '../../server/src/ai/moderation.js';
import { parseQuestion, ask } from '../../server/src/ai/ask.js';
import { validLine, template } from '../../server/src/ai/commentary.js';
import { buildState } from '../../shared/scorecard.js';
import { nextBall } from '../../server/src/sim/simulator.js';

const SECRET = Buffer.alloc(32, 7);

test('bucket boundaries and points', () => {
  assert.deepEqual([0, 5, 6, 10, 11].map(bucketFor), ['0-5', '0-5', '6-10', '6-10', '11+']);
  assert.equal(pointsFor('6-10', 8), 10);
  assert.equal(pointsFor('0-5', 8), 3);
  assert.equal(pointsFor('0-5', 14), 0);
});

test('the open over rolls into the next innings and match', () => {
  const state = (innings, overNumber, complete = false) =>
    ({ run: 4, complete: false, innings: Array.from({ length: innings }, (_, i) => ({ innings: i + 1, overNumber, complete })) });
  assert.deepEqual(openOver(state(1, 3)), { run: 4, innings: 1, over: 4 });
  assert.deepEqual(openOver(state(1, 20)), { run: 4, innings: 2, over: 1 });
  assert.deepEqual(openOver(state(2, 20)), { run: 5, innings: 1, over: 1 });
});

test('the sliding window allows 5 messages per 10 seconds', () => {
  const limit = memoryLimiter(5, 10_000);
  for (let i = 0; i < 5; i++) assert.equal(limit('u', 1000 + i), 0);
  assert.ok(limit('u', 2000) > 0);
  assert.equal(limit('other', 2000), 0);
  assert.equal(limit('u', 11_001), 0);
});

test('blocklist catches abuse and disguises but allows banter', () => {
  for (const bad of ['you idiot fuck off', 'f u c k', 'FUUUCK', 'sh1t', 'chutiya umpire', 'go kill yourself']) {
    assert.equal(blocklisted(bad), true, bad);
  }
  for (const fine of ['what a terrible shot', 'Mumbai 150/3, great batting', 'Dickwella is in', 'a class act', 'as good as it gets']) {
    assert.equal(blocklisted(fine), false, fine);
  }
});

test('ask maps questions to fixed queries and refuses the rest', () => {
  assert.equal(parseQuestion('Who is the top scorer?').intent, 'top_scorer');
  assert.equal(parseQuestion('what is the run rate').intent, 'run_rate');
  assert.equal(parseQuestion('how many runs do they need').intent, 'required');
  assert.equal(parseQuestion('Who will win?').intent, 'refuse');
  assert.equal(parseQuestion("what is Aarav Mehta's age").intent, 'refuse');
  assert.equal(parseQuestion('how is Aarav doing').player, 'Aarav Mehta');
});

test('ask does not answer a different question from the one asked', async () => {
  const state = buildState([nextBall(null, { run: 1 }, SECRET)]);
  for (const question of [
    'Who won the toss?', 'Who won the 2011 World Cup?', 'How many runs did Virat Kohli score?',
    'How many wickets did Bumrah take?', 'Score after 10 overs?', 'Runs in the powerplay?',
  ]) {
    assert.equal((await ask(question, state)).answered, false, question);
  }
  for (const question of [
    "What's the score?", 'who won', 'what is the Mumbai Monsoon score', 'how many runs do they need to win',
    'Who took the last wicket?', 'How was the last over?', 'who is batting', 'how many overs are left',
  ]) {
    assert.equal((await ask(question, state)).answered, true, question);
  }
});

test('abuse variants and direct insults are blocked without the LLM', () => {
  for (const bad of ['fuckers', 'you bitches', 'assholes', 'chutiyas', 'you are such an idiot', "you're stupid"]) {
    assert.equal(blocklisted(bad), true, bad);
  }
  for (const fine of ['that was a stupid shot', 'he has a niggle', 'you will love this over']) {
    assert.equal(blocklisted(fine), false, fine);
  }
});

test('ask answers only with numbers from the scorecard', async () => {
  let state = null;
  const balls = [];
  for (let i = 0; i < 30; i++) {
    balls.push(nextBall(state, { run: 1 }, SECRET));
    state = buildState([balls.at(-1)], state);
  }
  const inn = state.innings[0];
  const best = Math.max(...Object.values(inn.batters).map((b) => b.runs));
  const { answer } = await ask('who is the top scorer?', state);
  assert.match(answer, new RegExp(`with ${best} runs?`));
  assert.match((await ask('score?', state)).answer, new RegExp(`${inn.runs}/${inn.wickets} in ${inn.overs}`));
  assert.equal((await ask('who is the top scorer?', null)).answered, false);
});

test('commentary that invents facts is rejected', () => {
  const ball = { striker: 'Aarav Mehta', bowler: 'Sanjay Varma', runs: 1, extras: 0, total: 1, wicket: null };
  assert.equal(validLine('Aarav Mehta nudges Sanjay Varma for a single.', ball), true);
  assert.equal(validLine('SIX! Aarav Mehta goes big.', ball), false);
  assert.equal(validLine('Aarav Mehta moves to 50 with that.', ball), false);
  assert.equal(validLine('Kabir Rane watches from the other end.', ball), false);
  assert.equal(validLine('Aarav Mehta is clean bowled!', ball), false);
  const out = { ...ball, runs: 0, total: 0, wicket: { kind: 'bowled', playerOut: 'Aarav Mehta', fielder: null } };
  assert.equal(validLine('Aarav Mehta is caught off Sanjay Varma!', out), false);
  assert.equal(validLine('Sanjay Varma has bowled him, Aarav Mehta must go.', out), true);
  assert.ok(template(ball).includes('Aarav Mehta'));
});
