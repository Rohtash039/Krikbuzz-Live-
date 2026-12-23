// Pure ball generator. The next ball depends only on the match state and the run's secret,
// so it resumes correctly after a restart, and public history says nothing about the future.
import crypto from 'node:crypto';
import { newMatchState, currentInnings, MAX_OVERS } from '../../../shared/scorecard.js';
import { TEAMS, fixtureFor } from './players.js';

/**
 * Random numbers for one delivery: HMAC-SHA256(secret, run:innings:delivery). A small seeded
 * generator would not do, since its few bytes of state can be brute-forced from public balls.
 */
function randomFor(secret, label) {
  const bytes = crypto.createHmac('sha256', secret).update(label).digest();
  let i = 0;
  return () => bytes.readUInt32BE((i++ % 8) * 4) / 2 ** 32;
}

/** The run the next ball belongs to. */
export const runFor = (state, fallback = 1) => (!state ? fallback : state.complete ? state.run + 1 : state.run);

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

/** Who bats in innings `number`: sides swap, except that a super over pair starts with the last to bat. */
function sidesFor(state, number, [a, b]) {
  if (number === 1) return [a, b];
  const { battingTeam, bowlingTeam } = state.innings[number - 2];
  return number > 2 && number % 2 ? [battingTeam, bowlingTeam] : [bowlingTeam, battingTeam];
}

/** Anyone out in an earlier super over sits out the later ones. */
const outInSuperOvers = (state, team, number) => new Set(state.innings
  .slice(2, number - 1)
  .filter((i) => i.battingTeam === team)
  .flatMap((i) => i.fallOfWickets.map((w) => w.player)));

/**
 * Returns the next ball (without seq/ts) given the current match state. A one-off match brings
 * its own `teams`, `squads` and length; the demo follows the schedule.
 */
export function nextBall(state, override = {}, secret, { teams = null, squads = null, maxOvers = MAX_OVERS } = {}) {
  if (!secret?.length) throw new Error('nextBall needs the match secret');
  if (!state || state.complete) state = newMatchState(runFor(state, override.run ?? 1));
  const run = state.run;

  let inn = currentInnings(state);
  const newInnings = !inn || inn.complete;
  const number = newInnings ? (inn ? inn.innings + 1 : 1) : inn.innings;
  // Once a match has begun its own teams count, whatever the schedule says.
  const opening = state.innings[0];
  const pair = opening ? [opening.battingTeam, opening.bowlingTeam] : teams ?? fixtureFor(run);
  const [battingTeam, bowlingTeam] = sidesFor(state, number, pair);
  const target = number % 2 === 0 ? state.innings[number - 2].runs + 1 : null;
  if (newInnings) inn = null;

  const rng = randomFor(secret, `${run}:${number}:${inn?.deliveries ?? 0}`);
  const lineup = squads?.[battingTeam] ?? TEAMS[battingTeam];
  const fielders = squads?.[bowlingTeam] ?? TEAMS[bowlingTeam];
  const barred = outInSuperOvers(state, battingTeam, number);
  const unused = lineup.filter((n) => !inn?.batters[n] && !barred.has(n));
  const striker = inn?.striker ?? unused.shift();
  const nonStriker = inn?.nonStriker ?? unused.shift();

  const legalBalls = inn?.legalBalls ?? 0;
  const over = Math.floor(legalBalls / 6) + 1;
  // Five bowlers rotate, so nobody bowls two overs in a row; super overs use a different one each time.
  const five = fielders.slice(-5);
  const bowler = number > 2 ? five[4 - (Math.floor((number - 3) / 2) % 5)] : five[(over - 1) % 5];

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
    const roll = rng();
    // A free hit cannot get a batter out any other way.
    const kind = inn?.freeHit ? 'runout' : DISMISSALS[Math.floor(roll * DISMISSALS.length)];
    const keeper = fielders[4];
    const others = fielders.filter((n) => n !== bowler);
    const fielder = kind === 'stumped' ? keeper
      : kind === 'caught' || kind === 'runout' ? others[Math.floor(rng() * others.length)]
      : null;
    wicket = { kind, playerOut: striker, fielder };
  }

  // Matches that began with the super over rule keep it; older ones end level.
  const superOver = !opening || state.superOver;
  const legal = extraType !== 'wide' && extraType !== 'noball';
  return {
    run,
    innings: number,
    over,
    ball: (legalBalls % 6) + 1,
    battingTeam,
    bowlingTeam,
    target,
    ...(superOver && { superOver: true }),
    ...((state.maxOvers ?? maxOvers) !== MAX_OVERS && { maxOvers: state.maxOvers ?? maxOvers }),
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
