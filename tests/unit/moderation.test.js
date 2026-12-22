import test from 'node:test';
import assert from 'node:assert/strict';
import { blocklisted } from '../../server/src/ai/moderation.js';
import { DEV, HELDOUT, PROBE } from '../data/moderation.js';

// The local rules alone, with no LLM.
function score(set) {
  const flagged = set.filter(([text]) => blocklisted(text));
  const hits = flagged.filter(([, abusive]) => abusive).length;
  return {
    precision: hits / flagged.length,
    recall: hits / set.filter(([, abusive]) => abusive).length,
    wrong: set.filter(([text, abusive]) => blocklisted(text) !== Boolean(abusive)).map(([text]) => text),
  };
}

test('the labelled set is large enough', () => {
  assert.ok(DEV.length + HELDOUT.length >= 100);
});

test('every dev message is judged correctly', () => {
  assert.deepEqual(score(DEV).wrong, []);
});

test('held-out and probe messages: no false positives, and the score is reported', (t) => {
  for (const [name, set] of [['held-out', HELDOUT], ['probe', PROBE]]) {
    const { precision, recall } = score(set);
    t.diagnostic(`${name}: precision ${(precision * 100).toFixed(1)}%, recall ${(recall * 100).toFixed(1)}% of ${set.length}`);
    assert.equal(precision, 1, `${name} false positives`);
  }
  assert.ok(score(HELDOUT).recall >= 0.9);
});
