// What a scorer types, checked against the match as it stands and turned into an event.
// The provider adapter goes through here too, so nothing else can write a ball.
import {
  applyEvent, currentInnings, deliveryProblem, sidesFor, DISMISSAL_KINDS, MAX_OVERS,
} from '../../../shared/scorecard.js';
import { HttpError } from '../http.js';

const EXTRAS = [null, 'wide', 'noball', 'bye', 'legbye'];
const FIELDED = ['caught', 'stumped', 'runout'];

/** @type {(message: string) => never} */
const fail = (message) => { throw new HttpError(400, message); };
const whole = (value, min, max, what) =>
  (Number.isInteger(value) && value >= min && value <= max ? value : fail(`${what} must be from ${min} to ${max}`));

/** The innings the next ball belongs to, and who plays which part in it. */
function position({ state, teams, squads, maxOvers }) {
  if (state?.complete) throw new HttpError(409, 'This match is over');
  const last = currentInnings(state);
  const fresh = !last || last.complete;
  const number = fresh ? (last?.innings ?? 0) + 1 : last.innings;
  const opening = state?.innings[0];
  const pair = opening ? [opening.battingTeam, opening.bowlingTeam] : teams;
  const [battingTeam, bowlingTeam] = sidesFor(state ?? { innings: [] }, number, pair);
  const inn = fresh ? null : last;
  // Super overs: those out in an earlier one sit out, and nobody bowls two running.
  const earlier = number > 2 ? state.innings.slice(2, number - 1) : [];
  return {
    inn, number, battingTeam, bowlingTeam,
    barred: new Set(earlier.filter((i) => i.battingTeam === battingTeam).flatMap((i) => i.fallOfWickets.map((w) => w.player))),
    restingBowler: earlier.filter((i) => i.bowlingTeam === bowlingTeam).at(-1)?.bowler ?? null,
    batting: squads[battingTeam], fielding: squads[bowlingTeam],
    overs: number > 2 ? 1 : inn?.maxOvers ?? state?.maxOvers ?? maxOvers ?? MAX_OVERS,
    over: Math.floor((inn?.legalBalls ?? 0) / 6) + 1,
  };
}

/** The bowler, held to the laws when this starts a new over. */
function bowlerFor(at, named, state) {
  const { inn, over, fielding, overs, number } = at;
  const underWay = inn?.overNumber === over;
  const announced = state?.nextOver?.innings === number && state.nextOver.over === over ? state.nextOver.bowler : null;
  const bowler = named ?? announced ?? (underWay ? inn.bowler : null);
  if (!bowler) fail('Choose the bowler');
  if (!fielding.includes(bowler)) fail(`${bowler} is not in the fielding side`);
  if (bowler === at.restingBowler) fail(`${bowler} bowled their side's last super over`);
  if (!underWay && inn) {
    if (inn.lastOver?.over === over - 1 && inn.lastOver.bowler === bowler) fail('A bowler cannot bowl two overs running');
    const bowled = inn.overRunsList.filter((o) => o.bowler === bowler).length;
    if (bowled >= Math.ceil(overs / 5)) fail(`${bowler} has no overs left`);
  }
  return bowler;
}

function batters(at, entry) {
  const { inn, batting } = at;
  const striker = entry.striker ?? inn?.striker;
  const nonStriker = entry.nonStriker ?? inn?.nonStriker;
  if (!striker || !nonStriker) fail('Choose the new batter');
  if (striker === nonStriker) fail('The two batters must be different');
  for (const name of [striker, nonStriker]) {
    if (!batting.includes(name)) fail(`${name} is not in the batting side`);
    if (at.barred.has(name)) fail(`${name} was out in an earlier super over`);
    if (inn?.batters[name]?.out) fail(`${name} is already out`);
  }
  for (const name of [inn?.striker, inn?.nonStriker]) {
    if (name && name !== striker && name !== nonStriker) fail(`${name} is still at the crease`);
  }
  // Chosen against what the runs would give: remember it, so a later correction keeps it.
  const strikerSet = Boolean((inn?.striker && inn.striker !== striker) || (inn?.nonStriker && inn.nonStriker !== nonStriker));
  return { striker, nonStriker, ...(strikerSet && { strikerSet: true }) };
}

/** Runs and extras. \`runs\` is what was taken: off the bat, or as byes or wides. */
function scoring(entry) {
  const extraType = entry.extraType ?? null;
  if (!EXTRAS.includes(extraType)) fail('Unknown extraType');
  const taken = whole(entry.runs ?? 0, 0, 8, 'runs');
  if (extraType === 'wide') return { extraType, runs: 0, extras: 1 + taken };
  if (extraType === 'bye' || extraType === 'legbye') {
    return { extraType, runs: 0, extras: whole(taken, 1, 8, 'runs') };
  }
  if (extraType !== 'noball') return { extraType, runs: taken, extras: 0 };
  const bye = whole(entry.byes ?? 0, 0, 8, 'byes');
  const legbye = whole(entry.legbyes ?? 0, 0, 8, 'legbyes');
  if ((bye || legbye) && (taken || (bye && legbye))) fail('Runs off a no-ball are off the bat, byes or leg byes');
  return {
    extraType, runs: taken, extras: 1 + bye + legbye,
    ...((bye || legbye) && { breakdown: { noball: 1, ...(bye && { bye }), ...(legbye && { legbye }) } }),
  };
}

function wicketFor(entry, striker, at) {
  if (!entry.wicket) return null;
  const { kind, playerOut = striker, fielder = null } = entry.wicket;
  if (!DISMISSAL_KINDS.includes(kind)) fail('Unknown dismissal');
  if (FIELDED.includes(kind) && !at.fielding.includes(fielder)) fail('Choose the fielder');
  return { kind, playerOut, fielder: FIELDED.includes(kind) ? fielder : null };
}

function ball(entry, context) {
  const at = position(context);
  const { inn, number, over } = at;
  const state = context.state;
  const pair = batters(at, entry);
  const score = scoring(entry);
  const target = number % 2 === 0 ? inn?.target ?? state.nextTarget ?? state.innings[number - 2].runs + 1 : null;
  const event = {
    type: 'ball',
    run: context.run,
    innings: number,
    over,
    ball: ((inn?.legalBalls ?? 0) % 6) + 1,
    battingTeam: at.battingTeam,
    bowlingTeam: at.bowlingTeam,
    target,
    superOver: true,
    ...(context.maxOvers !== MAX_OVERS && { maxOvers: context.maxOvers }),
    ...pair,
    bowler: bowlerFor(at, entry.bowler, state),
    ...score,
    total: score.runs + score.extras,
    legal: score.extraType !== 'wide' && score.extraType !== 'noball',
    wicket: wicketFor(entry, pair.striker, at),
    ...(entry.boundary === false && (score.runs === 4 || score.runs === 6) && { boundary: false }),
  };
  const problem = deliveryProblem(inn, event);
  if (problem) fail(problem);
  return event;
}

const KINDS = {
  ball,
  // Announcing the bowler starts the over, which closes predictions for it.
  over_start(entry, context) {
    const at = position(context);
    return { type: 'over_start', run: context.run, innings: at.number, over: at.over, bowler: bowlerFor(at, entry.bowler, context.state) };
  },
  retire(entry, context) {
    const at = position(context);
    const { kind, player } = entry;
    if (!['hurt', 'out', 'timedout'].includes(kind)) fail('kind must be hurt, out or timedout');
    if (!at.inn) fail('Nobody is at the crease yet');
    if (kind === 'timedout') {
      if (!at.batting.includes(player) || at.inn.batters[player]) fail('Only a batter still to come in can be timed out');
    } else if (![at.inn.striker, at.inn.nonStriker].includes(player)) fail(`${player} is not at the crease`);
    return { type: 'retire', run: context.run, innings: at.number, kind, player };
  },
  penalty(entry, context) {
    const at = position(context);
    if (!at.inn) fail('Penalty runs need an innings under way');
    return { type: 'penalty', run: context.run, innings: at.number, runs: whole(entry.runs ?? 5, 1, 10, 'runs') };
  },
  // Rain: the scorer enters the new length and, for a chase, the target. Nothing is calculated.
  revise(entry, context) {
    const at = position(context);
    const bowled = Math.ceil((at.inn?.legalBalls ?? 0) / 6);
    const maxOvers = whole(entry.maxOvers, Math.max(1, bowled), 50, 'maxOvers');
    const target = entry.target == null ? null : whole(entry.target, 1, 2000, 'target');
    return { type: 'revise', run: context.run, maxOvers, ...(target && { target }) };
  },
  status(entry, context) {
    if (entry.status !== 'abandoned') fail('Only "abandoned" can be declared');
    if (context.state?.complete) throw new HttpError(409, 'This match is over');
    return { type: 'status', run: context.run, status: 'abandoned' };
  },
};

/**
 * \`entry\` as typed, \`context\` = { state, run, teams, squads, maxOvers }. Returns the event to
 * store, or throws 400 saying what is wrong.
 */
export function prepare(entry, context) {
  const kind = KINDS[entry?.type ?? 'ball'];
  if (!kind) fail('Unknown entry type');
  return kind(entry, context);
}

/** The state after \`events\`, for checking a replacement where it will go. */
export const stateAfter = (events) => events.reduce((state, event) => applyEvent(state, structuredClone(event)), null);
