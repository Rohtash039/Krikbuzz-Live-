// Pure ball generator. The next ball depends only on the match state and a seed derived
// from the fixture, innings and delivery number, so the demo replays identically and
// resumes correctly after a restart.
import { newMatchState, currentInnings } from '../../../shared/scorecard.js';
import { TEAMS, FIXTURES, fixtureFor } from './players.js';

function seeded(key) {
  let h = 2166136261;
  for (const c of key) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const OUTCOMES = [
  [0.33, { runs: 0 }],
  [0.33, { runs: 1 }],
  [0.08, { runs: 2 }],
  [0.005, { runs: 3 }],
  [0.11, { runs: 4 }],
  [0.055, { runs: 6 }],
  [0.045, { wicket: true }],
  [0.025, { extraType: 'wide' }],
  [0.008, { extraType: 'noball' }],
  [0.012, { extraType: 'legbye' }],
];

function pickOutcome(rng) {
  let roll = rng() * OUTCOMES.reduce((sum, [p]) => sum + p, 0);
  for (const [p, outcome] of OUTCOMES) {
    roll -= p;
    if (roll <= 0) return outcome;
  }
  return OUTCOMES[0][1];
}

const DISMISSALS = ['caught', 'caught', 'caught', 'bowled', 'bowled', 'lbw', 'runout', 'stumped'];

/** Returns the next ball (without seq/ts) given the current match state. */
export function nextBall(state, override = {}) {
  if (!state || state.complete) state = newMatchState(state ? state.run + 1 : override.run ?? 1);
  const run = state.run;
  const variant = (run - 1) % FIXTURES.length;

  let inn = currentInnings(state);
  const newInnings = !inn || inn.complete;
  const number = newInnings ? (inn ? inn.innings + 1 : 1) : inn.innings;
  const [a, b] = fixtureFor(run);
  const battingTeam = number === 1 ? a : b;
  const bowlingTeam = number === 1 ? b : a;
  const target = number === 2 ? state.innings[0].runs + 1 : null;
  if (newInnings) inn = null;

  const rng = seeded(`${variant}:${number}:${inn?.deliveries ?? 0}`);
  const lineup = TEAMS[battingTeam];
  const fielders = TEAMS[bowlingTeam];
  const unused = lineup.filter((n) => !inn?.batters[n]);
  const striker = inn?.striker ?? unused.shift();
  const nonStriker = inn?.nonStriker ?? unused.shift();

  const legalBalls = inn?.legalBalls ?? 0;
  const over = Math.floor(legalBalls / 6) + 1;
  // Five bowlers rotate, so nobody bowls more than four overs or two in a row.
  const bowler = fielders.slice(-5)[(over - 1) % 5];

  const forced = override.runs != null || override.extraType != null || override.wicket;
  const outcome = forced ? override : pickOutcome(rng);
  const extraType = outcome.extraType ?? null;

  let runs = outcome.wicket ? 0 : outcome.runs ?? 0;
  let extras = 0;
  if (extraType === 'wide' || extraType === 'noball') extras = 1;
  if (extraType === 'bye' || extraType === 'legbye') {
    extras = outcome.runs || 1;
    runs = 0;
  }
  if (extraType === 'wide') runs = 0;

  let wicket = null;
  if (outcome.wicket && !extraType) {
    const kind = DISMISSALS[Math.floor(rng() * DISMISSALS.length)];
    const keeper = fielders[4];
    const others = fielders.filter((n) => n !== bowler);
    const fielder = kind === 'stumped' ? keeper
      : kind === 'caught' || kind === 'runout' ? others[Math.floor(rng() * others.length)]
      : null;
    wicket = { kind, playerOut: striker, fielder };
  }

  const legal = extraType !== 'wide' && extraType !== 'noball';
  return {
    run,
    innings: number,
    over,
    ball: (legalBalls % 6) + 1,
    battingTeam,
    bowlingTeam,
    target,
    striker,
    nonStriker,
    bowler,
    runs,
    extras,
    extraType,
    total: runs + extras,
    legal,
    wicket,
  };
}
