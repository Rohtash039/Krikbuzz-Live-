// Regressions from the fan evaluation (tests/eval/fan-questions.js), without any model.
import test from 'node:test';
import assert from 'node:assert/strict';
import { evalMatch } from '../eval/match.js';
import { FAN_QUESTIONS } from '../eval/fan-questions.js';
import { ask } from '../../server/src/ai/ask/index.js';

const match = evalMatch();
const NEEDS_MODEL = new Set(['whats the scor']); // a typo: translating it is the model's job

test('every fan question is answered correctly or rightly refused', async () => {
  const wrong = [];
  for (const [question, expected] of FAN_QUESTIONS) {
    if (NEEDS_MODEL.has(question)) continue;
    const { answer, answered } = await ask(question, match);
    const ok = expected ? answered && expected.every((re) => re.test(answer)) : !answered;
    if (!ok) wrong.push(`${question} -> ${answer}`);
  }
  assert.deepEqual(wrong, []);
});

test('questions close to the new wordings are still refused', async () => {
  for (const question of [
    'who hit more sixes', 'score when they were 3 down', 'how many did he make', 'will anyone get a fifty',
    'runs in the last 5 balls', 'who has the ball the most', 'did anyone get a duck', 'how many runs did Chennai give away to Kabir',
  ]) {
    assert.equal((await ask(question, match)).answered, false, question);
  }
});

test('extras "given away" are the ones the bowling side conceded', async () => {
  const [first, second] = match.state.innings;
  assert.match((await ask('extras given away by Chennai', match)).answer, new RegExp(`Chennai Cyclones conceded ${first.extras.total} extras`));
  assert.match((await ask('extras Chennai got', match)).answer, new RegExp(`\\b${second.extras.total} extras`));
});

test('no answer nests brackets', async () => {
  for (const question of ['highest partnership', 'current partnership', 'who is on strike']) {
    assert.doesNotMatch((await ask(question, match)).answer, /\([^)]*\(/, question);
  }
});
