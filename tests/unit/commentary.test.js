import test from 'node:test';
import assert from 'node:assert/strict';
import { SINGLE, BOWLED, HOSTILE_SINGLE, HOSTILE_BOWLED } from '../data/hostile-lines.js';
import { lineProblem, decorate, choose } from '../../server/src/ai/commentary.js';
import { templateProblem, vocabularyFor } from '../../server/src/ai/validator.js';
import { OUTCOMES, outcomeKey, targetFor, fill } from '../../server/src/ai/outcomes.js';
import { BUILTIN } from '../../server/src/ai/builtin.js';
import { ALL_PLAYERS } from '../../server/src/sim/players.js';
import { nextBall } from '../../server/src/sim/simulator.js';
import { applyBall } from '../../shared/scorecard.js';

test('hostile lines are all rejected', () => {
  for (const line of HOSTILE_SINGLE) assert.notEqual(lineProblem(line, SINGLE), null, line);
  for (const line of HOSTILE_BOWLED) assert.notEqual(lineProblem(line, BOWLED), null, line);
});

test('honest lines are accepted', () => {
  for (const line of [
    'Aarav Mehta takes a single off Sanjay Varma.',
    'Just the one for Aarav Mehta.',
    'Mehta rotates the strike.',
  ]) assert.equal(lineProblem(line, SINGLE), null, line);
  assert.equal(lineProblem('Bowled! Aarav Mehta is out to Sanjay Varma.', BOWLED), null);
});

test('templates may only use the slots their outcome has, and no numbers', () => {
  assert.equal(templateProblem('{batter} takes a single off {bowler}.', 'run:1'), null);
  assert.match(templateProblem('{fielder} stops it and {batter} takes one.', 'run:1'), /slot/);
  assert.match(templateProblem('{striker} takes one.', 'run:1'), /slot/);
  assert.match(templateProblem('{batter} takes 1.', 'run:1'), /number/);
  assert.match(templateProblem('{batter} takes four.', 'run:1'), /four/);
  assert.match(templateProblem('{batter} takes one off {bowler} at point.', 'run:1'), /point/);
});

test('a template cannot contradict the ball it is used for', () => {
  for (const [line, key] of [
    ['{batter} takes a run.', 'dot'],
    ['{batter} adds to the total.', 'dot'],
    ['{batter} moves the score on.', 'dot'],
    ['{batter} collects from {bowler}.', 'dot'],
    ['{batter} adds to the total.', 'wicket:bowled'],
    ['{batter} is out as the run comes.', 'wicket:caught'],
    ['{batter} takes a run.', 'run:4'],
    ['A single for {batter}.', 'run:2'],
    ['{bowler} claims the wicket.', 'wicket:runout'],
  ]) assert.notEqual(templateProblem(line, key), null, `${key}: ${line}`);
  for (const [line, key] of [
    ['No run for {batter}.', 'dot'],
    ['{batter} adds nothing to the total.', 'dot'],
    ['{fielder} runs out {batter}.', 'wicket:runout'],
    ['{batter} adds to the total.', 'run:4'],
    ['A couple of runs for {batter}.', 'run:2'],
  ]) assert.equal(templateProblem(line, key), null, `${key}: ${line}`);
});

test('each delivery maps to an exact outcome', () => {
  const key = (runs, extraType = null, extras = 0, wicket = null) =>
    outcomeKey({ runs, extraType, total: runs + extras, wicket });
  assert.equal(key(0), 'dot');
  assert.equal(key(4), 'run:4');
  assert.equal(key(0, 'wide', 1), 'wide:1');
  assert.equal(key(4, 'noball', 1), 'noball:5');
  assert.equal(key(0, 'legbye', 2), 'legbye:2');
  assert.equal(key(0, null, 0, { kind: 'lbw' }), 'wicket:lbw');
  assert.equal(OUTCOMES.length, 14);
  assert.equal(OUTCOMES.reduce((n, k) => n + targetFor(k), 0), 195);
});

test('every built-in line passes the same rules, with enough for dots and singles', () => {
  for (const [kind, lines] of Object.entries(BUILTIN)) {
    const key = { run: 'run:5', wide: 'wide:5', noball: 'noball:5', bye: 'bye:2', legbye: 'legbye:1' }[kind] ?? kind;
    for (const line of lines) assert.equal(templateProblem(line, key), null, `${kind}: ${line}`);
  }
  for (const key of OUTCOMES) assert.ok((BUILTIN[key] ?? BUILTIN[key.split(':')[0]])?.length, key);
  assert.ok(BUILTIN.dot.length >= 20 && BUILTIN['run:1'].length >= 20);
  // A player's name must never count as an ordinary word.
  const vocabulary = new Set(OUTCOMES.flatMap((key) => [...vocabularyFor(key)]));
  for (const part of ALL_PLAYERS.flatMap((n) => n.toLowerCase().split(' '))) assert.ok(!vocabulary.has(part), part);
});

test('no line repeats within 20 balls, and every slot is filled', () => {
  for (let run = 1; run <= 3; run++) {
    let state = null;
    const recent = [];
    let count = 0;
    while (!state?.complete) {
      const ball = nextBall(state, { run }, Buffer.alloc(32, run));
      decorate(ball, recent.slice(-19));
      assert.ok(!recent.slice(-19).includes(ball.templateId), `repeat of ${ball.templateId}`);
      assert.doesNotMatch(ball.commentary, /[{}]|undefined|null/);
      assert.equal(ball.commentarySource, 'builtin');
      assert.equal(lineProblem(ball.commentary, ball), null, ball.commentary);
      recent.push(ball.templateId);
      state = applyBall(state, ball);
      count++;
    }
    assert.ok(count > 100);
  }
});

test('when every line has been used recently, the least recently used one comes back', () => {
  const ids = BUILTIN['wicket:lbw'].map((_, i) => `b:wicket:lbw:${i}`);
  const recent = [ids[2], ...ids.filter((_, i) => i !== 2)];
  assert.equal(choose('wicket:lbw', recent).id, ids[2]);
});

test('unusual outcomes still get a line', () => {
  const ball = { ...SINGLE, runs: 4, extras: 1, total: 5, extraType: 'noball' };
  decorate(ball);
  assert.match(ball.commentary, /Sanjay Varma/);
  assert.equal(fill('{runs} from {bowler}', ball), '5 from Sanjay Varma');
});
