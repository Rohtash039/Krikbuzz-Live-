// Corrections are events too: the log is never edited. Replaying it gives the match as it now
// stands, with whatever followed from the mistake worked out again.
import { applyEvent, deliveryProblem } from './scorecard.js';

export class Impossible extends Error {
  constructor() {
    super('That change makes a later entry impossible. Undo back to it and enter it again.');
  }
}

const refuse = () => { throw new Impossible(); };

/**
 * A ball replayed after a change: its over, ball number, target and who faced it follow from
 * what now comes before it. Runs, extras, wicket and bowler are what the scorer saw.
 * @param {any} state
 * @param {any} ball
 */
function placeBall(state, ball) {
  const number = ball.innings;
  const inn = state?.innings[number - 1];
  if (state?.complete || inn?.complete) refuse();
  if (!inn && number > 1 && !state?.innings[number - 2]?.complete) refuse();

  const legalBalls = inn?.legalBalls ?? 0;
  const placed = { ...ball, over: Math.floor(legalBalls / 6) + 1, ball: (legalBalls % 6) + 1 };
  if (number % 2 === 0) placed.target = inn?.target ?? state.nextTarget ?? state.innings[number - 2].runs + 1;
  if (inn) {
    const named = [ball.striker, ball.nonStriker];
    if (named.some((name) => inn.batters[name]?.out)) refuse();
    const ends = [inn.striker, inn.nonStriker];
    const here = ends.filter(Boolean);
    if (here.some((name) => !named.includes(name))) refuse();
    // A striker the scorer set by hand is what happened; otherwise the runs before decide.
    if (!ball.strikerSet && here.length === 2) [placed.striker, placed.nonStriker] = ends;
    if (!ball.strikerSet && here.length === 1) {
      const arriving = named.find((name) => name !== here[0]);
      [placed.striker, placed.nonStriker] = ends[0] ? [here[0], arriving] : [arriving, here[0]];
    }
  }
  // A line written for the other batter would now be wrong.
  if (placed.striker !== ball.striker && ball.commentary) {
    Object.assign(placed, { commentary: `${placed.bowler} to ${placed.striker}.`, commentarySource: 'builtin', templateId: null });
  }
  if (deliveryProblem(inn, placed)) refuse();
  return placed;
}

/**
 * @param {any} state
 * @param {any} event
 */
function place(state, event) {
  if (event.type === 'ball') return placeBall(state, event);
  if (event.type === 'over_start') {
    return { ...event, over: Math.floor((state?.innings[event.innings - 1]?.legalBalls ?? 0) / 6) + 1 };
  }
  if (event.type === 'retire') {
    const inn = state?.innings[event.innings - 1];
    const there = inn && [inn.striker, inn.nonStriker].includes(event.player);
    if (event.kind === 'timedout' ? !inn || inn.batters[event.player] : !there) refuse();
  }
  return event;
}

/**
 * The log with its corrections applied: the events that count, and the state they add up to.
 * @param {any[]} log
 */
export function replay(log) {
  const fixes = new Map(); // seq -> replacement, or null to take it back; the latest wins
  for (const event of log) if (event.type === 'correction') fixes.set(event.target, event.replacement);

  let state = null;
  let changed = false;
  /** @type {any[]} */
  const events = [];
  for (const original of log) {
    if (original.type === 'correction') continue;
    let event = original;
    if (fixes.has(original.seq)) {
      changed = true;
      const replacement = fixes.get(original.seq);
      if (!replacement) continue;
      event = { ...replacement, seq: original.seq, matchId: original.matchId, run: original.run, ts: original.ts };
    }
    if (changed) event = place(state, event);
    state = applyEvent(state, event);
    events.push(event);
  }
  return { state, events };
}
