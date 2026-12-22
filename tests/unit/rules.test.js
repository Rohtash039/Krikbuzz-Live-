import test from 'node:test';
import assert from 'node:assert/strict';
import { bucketFor, pointsFor } from '../../shared/buckets.js';
import { memoryLimiter } from '../../server/src/core/ratelimit.js';
import { openOver } from '../../server/src/core/predictions.js';
import { blocklisted } from '../../server/src/ai/moderation.js';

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

test('abuse variants and direct insults are blocked without the LLM', () => {
  for (const bad of ['fuckers', 'you bitches', 'assholes', 'chutiyas', 'you are such an idiot', "you're stupid"]) {
    assert.equal(blocklisted(bad), true, bad);
  }
  for (const fine of ['that was a stupid shot', 'he has a niggle', 'you will love this over']) {
    assert.equal(blocklisted(fine), false, fine);
  }
});
