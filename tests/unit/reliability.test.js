import test from 'node:test';
import assert from 'node:assert/strict';
import { breaker } from '../../server/src/ai/breaker.js';
import { sender } from '../../server/src/realtime/pressure.js';
import { coalesce } from '../../server/src/core/coalesce.js';
import { shared } from '../../server/src/core/cache.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('a breaker opens after failures in a row, then lets one call try', () => {
  const circuit = breaker({ after: 3, coolMs: 1000 });
  for (const at of [0, 1, 2]) {
    assert.equal(circuit.allow(at), true);
    circuit.fail(at);
  }
  assert.deepEqual([circuit.allow(500), circuit.state(500)], [false, 'open']);
  assert.equal(circuit.allow(1500), true, 'one to try');
  assert.equal(circuit.allow(1500), false, 'and only one');
  circuit.fail(1500);
  assert.equal(circuit.allow(1600), false);
  assert.equal(circuit.allow(3000), true);
  circuit.release(); // it was never sent
  assert.equal(circuit.allow(3000), true);
  circuit.ok();
  assert.deepEqual([circuit.state(3000), circuit.allow(3000)], ['closed', true]);
});

test('one success between failures keeps it closed', () => {
  const circuit = breaker({ after: 2 });
  for (let i = 0; i < 5; i++) {
    circuit.fail();
    circuit.ok();
  }
  assert.equal(circuit.allow(), true);
});

function socket() {
  const ws = { OPEN: 1, readyState: 1, bufferedAmount: 0, sent: [], dropped: false };
  ws.send = (data) => ws.sent.push(data);
  ws.terminate = () => { ws.dropped = true; ws.readyState = 3; };
  return ws;
}
const send = sender({ shedBytes: 100, slowBytes: 500, slowMs: 1000, hardBytes: 5000 });

test('a client behind for a moment is waited for; only one that stays behind is dropped', () => {
  const ws = socket();
  ws.bufferedAmount = 900;
  send(ws, 'ball', false, 0); // a long replay, just sent
  send(ws, 'ball', false, 900);
  ws.bufferedAmount = 0;
  send(ws, 'ball', false, 1500); // it drained in time
  ws.bufferedAmount = 900;
  send(ws, 'ball', false, 1600);
  send(ws, 'ball', false, 2500);
  assert.deepEqual([ws.sent.length, ws.dropped], [5, false]);
  send(ws, 'ball', false, 2700);
  assert.equal(ws.dropped, true);
});

test('chat and leaderboards are skipped first, balls never', () => {
  const ws = socket();
  ws.bufferedAmount = 200;
  send(ws, 'chat', true, 0);
  send(ws, 'ball', false, 0);
  assert.deepEqual(ws.sent, ['ball']);
  ws.bufferedAmount = 6000;
  send(ws, 'ball', false, 1);
  assert.equal(ws.dropped, true, 'far beyond: at once');
});

test('a burst becomes one call now and one after, and nothing is missed', async () => {
  const calls = [];
  const run = coalesce((key) => calls.push(key), 100);
  for (let i = 0; i < 10; i++) run('a');
  run('b');
  assert.deepEqual(calls, ['a', 'b']);
  await sleep(150);
  assert.deepEqual(calls, ['a', 'b', 'a']);
  await sleep(150);
  run('a');
  assert.deepEqual(calls, ['a', 'b', 'a', 'a'], 'quiet again, so at once');
});

test('readers at the same moment share one load; failures and changes are not kept', async () => {
  const reads = shared(100);
  let loads = 0;
  const load = async () => {
    await sleep(20);
    return ++loads;
  };
  assert.deepEqual(await Promise.all([reads('k', load), reads('k', load), reads('k', load)]), [1, 1, 1]);
  assert.equal(await reads('k', load), 1);
  reads.forget('k');
  assert.equal(await reads('k', load), 2);
  await sleep(130);
  assert.equal(await reads('k', load), 3, 'it lapses');
  await assert.rejects(reads('bad', async () => { throw new Error('no'); }));
  assert.equal(await reads('bad', load), 4, 'tried again');
});
