// Display-side figures derived from the scorecard. Nothing here is estimated by a model.
import { MAX_OVERS } from '../../../shared/scorecard.js';

export const strikeRate = (b) => (b?.balls ? ((b.runs * 100) / b.balls).toFixed(1) : '0.0');

export const projected = (inn) =>
  (inn.legalBalls >= 6 ? Math.round((inn.runs / inn.legalBalls) * (inn.maxOvers ?? MAX_OVERS) * 6) : null);

/** Over number a wicket fell in, from its "overs.balls" text. */
const overOf = (text) => {
  const [o, b] = text.split('.').map(Number);
  return b ? o + 1 : Math.max(o, 1);
};

/** Completed overs plus the one in progress, with running totals and wickets (and wickets down). */
export function overByOver(inn) {
  if (!inn) return [];
  const overs = inn.overRunsList.map((o) => ({ ...o, live: false }));
  if (inn.overNumber && inn.lastOver?.over !== inn.overNumber) {
    overs.push({ over: inn.overNumber, runs: inn.overRuns, bowler: inn.bowler, live: true });
  }
  let total = 0;
  let down = 0;
  return overs.map((o) => {
    total += o.runs;
    const wickets = inn.fallOfWickets.filter((w) => overOf(w.overs) === o.over);
    down += wickets.length;
    return { ...o, total, wickets, down };
  });
}

/** Legal balls still to be bowled before the next over starts. */
export function ballsToNextOver(inn) {
  if (!inn || inn.complete) return 0;
  const rest = inn.legalBalls % 6;
  if (rest) return 6 - rest;
  // Either the over just ended, or it has only had wides and no-balls so far.
  return inn.overNumber > inn.legalBalls / 6 ? 6 : 0;
}

export function partnershipPair(inn) {
  return [inn.striker, inn.nonStriker].filter(Boolean);
}
