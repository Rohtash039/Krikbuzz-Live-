import test from 'node:test';
import assert from 'node:assert/strict';
import { SINGLE, BOWLED, HOSTILE_SINGLE, HOSTILE_BOWLED } from '../data/hostile-lines.js';
import { lineProblem, decorate, choose, parseList } from '../../server/src/ai/commentary.js';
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

test('plain words the model needs are allowed, without opening the door to new claims', () => {
  for (const [line, key] of [
    ['{batter} faces {bowler} and gets no run.', 'dot'],
    ['{bowler} delivers, and no run for {batter}.', 'dot'],
    ['{batter} takes a single from {bowler}\'s delivery.', 'run:1'],
  ]) assert.equal(templateProblem(line, key), null, `${key}: ${line}`);
  for (const [line, key] of [
    ['{batter} bowls to {bowler}, no run.', 'dot'], // roles swapped
    ['{batter} delivers, no run.', 'dot'],
    ['{bowler} receives it, no run.', 'dot'],
    ['{batter} is bowled by {bowler}, no run.', 'dot'], // a dismissal
    ['A chance for {bowler}, no run.', 'dot'], // an invented dropped catch
    ['{batter} takes a single with a calm strike.', 'run:1'], // a described shot
  ]) assert.notEqual(templateProblem(line, key), null, `${key}: ${line}`);
});

test('lines from the pilot that claim things one ball cannot show are rejected', () => {
  for (const [line, key] of [
    ['A run keeps the strike for {batter}.', 'run:1'], // a single hands the strike over
    ['{batter} finds a run and keeps the strike.', 'run:1'],
    ['Dot ball again, {bowler} holds {batter}.', 'dot'],
    ['{batter} is still quiet.', 'dot'],
    ['{bowler} gives a dot ball, {batter} stays scoreless.', 'dot'],
  ]) assert.notEqual(templateProblem(line, key), null, `${key}: ${line}`);
  assert.equal(templateProblem('{batter} is held scoreless this ball.', 'dot'), null);
});

test('a one-run extra may say "one", and only when it was one', () => {
  for (const key of ['wide:1', 'noball:1', 'legbye:1']) {
    assert.equal(templateProblem('One extra run from {bowler}.', key), null, key);
  }
  assert.match(templateProblem('One extra run from {bowler}.', 'wide:5'), /one/);
});

test('wides and no balls are never credited to the batter', () => {
  for (const [line, key] of [
    ['{bowler} strays wide, a single extra for {batter}.', 'wide:1'],
    ['Wide from {bowler} gives {batter} one free run.', 'wide:1'],
    ['One bonus run from {bowler}\'s no ball, {batter} takes it.', 'noball:1'],
    ['A no ball by {bowler} adds one run to {batter}\'s tally.', 'noball:1'],
    ['A leg bye off {bowler} goes to {batter}\'s score.', 'legbye:1'],
  ]) assert.match(templateProblem(line, key) ?? '', /credits the batter/, line);
  assert.equal(templateProblem('{bowler} sends a wide to {batter}.', 'wide:1'), null);
});

test('word-salad around "dot" is rejected', () => {
  for (const line of ['{batter} gets a ball from {bowler} had dot.', '{batter} takes a delivery from {bowler} – dot.',
    '{batter} meets {bowler} and the delivery is dot.']) assert.notEqual(templateProblem(line, 'dot'), null, line);
  for (const line of ['Dot ball from {bowler}.', 'A dot from {bowler} to {batter}.']) assert.equal(templateProblem(line, 'dot'), null, line);
});

test('a cut-off reply still yields its complete lines', () => {
  assert.deepEqual(parseList('["One.", "Two \\"b\\".", "Thr'), ['One.', 'Two "b".']);
  assert.deepEqual(parseList('```json\n["a"]\n```'), ['a']);
  assert.equal(parseList('no list here'), null);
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
