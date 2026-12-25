// Pure scorecard reducer: a match state is nothing but the balls applied to it.
// Used by the server, the simulator and the browser, so all three always agree.

/** @typedef {import('../types/cricket.js').Ball} Ball */
/** @typedef {import('../types/cricket.js').Innings} Innings */
/** @typedef {import('../types/cricket.js').MatchState} MatchState */
/** @typedef {import('../types/cricket.js').MatchEvent} MatchEvent */

export const MAX_OVERS = 20;
export const MAX_WICKETS = 10;
/** Dismissals the bowler is credited with. */
export const BOWLERS_WICKET = new Set(['bowled', 'caught', 'lbw', 'stumped', 'hitwicket']);
export const DISMISSAL_KINDS = [...BOWLERS_WICKET, 'runout', 'obstructing', 'hittwice'];

// What can still get a batter out off each kind of delivery.
const ON_A_NOBALL = new Set(['runout', 'obstructing', 'hittwice']);
const ON_A_WIDE = new Set(['runout', 'stumped', 'hitwicket', 'obstructing']);

/**
 * Why this ball could not have happened as described, or null. `inn` is as it stood before.
 * @param {Innings | null | undefined} inn
 * @param {any} ball
 */
export function deliveryProblem(inn, ball) {
  const { wicket } = ball;
  if (!wicket) return null;
  if (![ball.striker, ball.nonStriker].includes(wicket.playerOut)) return 'The batter given out is not at the crease';
  if (!['runout', 'obstructing'].includes(wicket.kind) && wicket.playerOut !== ball.striker) {
    return 'Only the striker can be out that way';
  }
  if ((ball.extraType === 'noball' || inn?.freeHit) && !ON_A_NOBALL.has(wicket.kind)) {
    return ball.extraType === 'noball' ? 'A batter cannot be out that way off a no-ball' : 'A batter cannot be out that way on a free hit';
  }
  if (ball.extraType === 'wide' && !ON_A_WIDE.has(wicket.kind)) return 'A batter cannot be out that way off a wide';
  return null;
}

/**
 * Who bats in innings `number`: sides swap, except that a super over pair starts with the last to bat.
 * @param {{ innings: Innings[] }} state
 * @param {number} number
 * @param {[string, string]} teams
 * @returns {[string, string]}
 */
export function sidesFor(state, number, [a, b]) {
  if (number === 1) return [a, b];
  const { battingTeam, bowlingTeam } = state.innings[number - 2];
  return number > 2 && number % 2 ? [battingTeam, bowlingTeam] : [bowlingTeam, battingTeam];
}

/** @returns {MatchState} */
export const newMatchState = (run = 1) => ({ run, innings: [], result: null, complete: false });

/** @param {number} legalBalls */
export const oversText = (legalBalls) => `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
/**
 * @param {number} runs
 * @param {number} legalBalls
 */
export const rate = (runs, legalBalls) => (legalBalls ? Math.round((runs * 600) / legalBalls) / 100 : 0);

// Innings after the second are super overs: one over, two wickets.
/**
 * @param {MatchState} state
 * @param {Ball} ball
 * @returns {Innings}
 */
const newInnings = (state, ball) => ({
  innings: ball.innings,
  maxOvers: ball.innings > 2 ? 1 : state.maxOvers ?? ball.maxOvers ?? MAX_OVERS,
  maxWickets: ball.innings > 2 ? 2 : MAX_WICKETS,
  freeHit: false,
  battingTeam: ball.battingTeam,
  bowlingTeam: ball.bowlingTeam,
  target: (ball.innings % 2 === 0 ? state.nextTarget : null) ?? ball.target ?? null,
  runs: 0,
  wickets: 0,
  legalBalls: 0,
  deliveries: 0,
  overs: '0.0',
  runRate: 0,
  extras: { wide: 0, noball: 0, bye: 0, legbye: 0, penalty: 0, total: 0 },
  batters: {},
  bowlers: {},
  striker: null,
  nonStriker: null,
  bowler: null,
  overRuns: 0,
  overNumber: 0,
  thisOver: [],
  lastOver: null,
  overRunsList: [],
  partnership: { runs: 0, balls: 0 },
  partnerships: [], // finished stands
  moments: [], // what mattered, kept with the scorecard after the balls are gone
  fallOfWickets: [],
  requiredRuns: null,
  ballsRemaining: (ball.innings > 2 ? 1 : state.maxOvers ?? ball.maxOvers ?? MAX_OVERS) * 6,
  requiredRate: null,
  complete: false,
});

/**
 * @param {Innings} inn
 * @param {string} name
 */
const batter = (inn, name) => {
  inn.batters[name] ??= {
    name, order: Object.keys(inn.batters).length + 1,
    runs: 0, balls: 0, fours: 0, sixes: 0, out: false, howOut: null, retired: false,
  };
  return inn.batters[name];
};

/**
 * @param {Innings} inn
 * @param {string} name
 */
const bowlerRec = (inn, name) => {
  inn.bowlers[name] ??= { name, legalBalls: 0, overs: '0.0', runs: 0, wickets: 0, economy: 0 };
  return inn.bowlers[name];
};

/**
 * @param {import('../types/cricket.js').Wicket} w
 * @param {string} bowler
 */
const dismissalText = (w, bowler) => {
  switch (w.kind) {
    case 'bowled': return `b ${bowler}`;
    case 'lbw': return `lbw b ${bowler}`;
    case 'caught': return `c ${w.fielder} b ${bowler}`;
    case 'stumped': return `st ${w.fielder} b ${bowler}`;
    case 'runout': return `run out (${w.fielder})`;
    case 'hitwicket': return `hit wicket b ${bowler}`;
    case 'obstructing': return 'obstructing the field';
    case 'hittwice': return 'hit the ball twice';
    default: return w.kind;
  }
};

/**
 * Runs physically completed between the wickets; odd means the batters swapped ends.
 * @param {Ball} ball
 */
const runsRun = (ball) => {
  if (ball.breakdown) return ball.runs + (ball.breakdown.bye ?? 0) + (ball.breakdown.legbye ?? 0);
  if (ball.extraType === 'wide') return ball.extras - 1;
  if (ball.extraType === 'bye' || ball.extraType === 'legbye') return ball.extras;
  return ball.runs;
};

/** @param {Ball} ball */
export const ballLabel = (ball) => {
  if (ball.wicket) return 'W';
  if (ball.extraType === 'wide') return `${ball.extras}wd`;
  if (ball.extraType === 'noball') return `${ball.total}nb`;
  if (ball.extraType) return `${ball.extras}${ball.extraType === 'bye' ? 'b' : 'lb'}`;
  return String(ball.runs);
};

/**
 * Applies one ball, mutating and returning `state`. A ball from a newer run starts a fresh match.
 * @param {MatchState | null | undefined} state
 * @param {Ball} ball
 * @returns {MatchState}
 */
export function applyBall(state, ball) {
  if (!state || ball.run !== state.run) state = newMatchState(ball.run);
  state.maxOvers ??= ball.maxOvers ?? MAX_OVERS;
  if (ball.superOver) state.superOver = true;

  let inn = state.innings[ball.innings - 1];
  if (!inn) {
    inn = state.innings[ball.innings - 1] = newInnings(state, ball);
    delete state.nextTarget;
  }

  if (ball.over !== inn.overNumber) {
    inn.overNumber = ball.over;
    inn.overRuns = 0;
    inn.thisOver = [];
  }

  const striker = batter(inn, ball.striker);
  const partner = batter(inn, ball.nonStriker);
  striker.retired = partner.retired = false;
  const bowler = bowlerRec(inn, ball.bowler);

  const wide = ball.extraType === 'wide';
  const noball = ball.extraType === 'noball';
  const legal = !wide && !noball;
  const total = ball.runs + ball.extras;

  inn.runs += total;
  inn.overRuns += total;
  inn.deliveries += 1;
  if (legal) {
    inn.legalBalls += 1;
    bowler.legalBalls += 1;
  }
  if (ball.extraType) {
    for (const [kind, runs] of Object.entries(ball.breakdown ?? { [ball.extraType]: ball.extras })) inn.extras[/** @type {keyof Innings['extras']} */ (kind)] += runs;
    inn.extras.total += ball.extras;
  }
  // After a no-ball the next delivery is a free hit, and stays one through a wide or no-ball.
  inn.freeHit = noball || (wide && inn.freeHit);

  striker.runs += ball.runs;
  if (!wide) striker.balls += 1;
  if (ball.runs === 4 && ball.boundary !== false) striker.fours += 1;
  if (ball.runs === 6 && ball.boundary !== false) striker.sixes += 1;

  // Byes and leg byes are not charged to the bowler, even off a no-ball.
  bowler.runs += ball.runs + (wide ? ball.extras : noball ? ball.breakdown?.noball ?? ball.extras : 0);
  bowler.overs = oversText(bowler.legalBalls);
  bowler.economy = rate(bowler.runs, bowler.legalBalls);

  const standBefore = inn.partnership.runs;
  inn.partnership.runs += total;
  if (!wide) inn.partnership.balls += 1;
  inn.partnership.pair = [ball.striker, ball.nonStriker];
  noteMilestones(inn, striker, { runs: striker.runs - ball.runs, total: inn.runs - total, stand: standBefore });

  let onStrike = ball.striker;
  let offStrike = ball.nonStriker;
  if (runsRun(ball) % 2 === 1) [onStrike, offStrike] = [offStrike, onStrike];
  inn.striker = onStrike;
  inn.nonStriker = offStrike;

  if (ball.wicket) {
    fallOfWicket(inn, ball.wicket.playerOut, dismissalText(ball.wicket, ball.bowler));
    // The parts too, so it can be said in another language.
    inn.batters[ball.wicket.playerOut].dismissal = { kind: ball.wicket.kind, bowler: ball.bowler, fielder: ball.wicket.fielder };
    if (BOWLERS_WICKET.has(ball.wicket.kind)) bowler.wickets += 1;
  }

  inn.thisOver.push(ballLabel(ball));
  if (ball.wicket) note(inn, { kind: 'wicket', player: ball.wicket.playerOut });
  const overDone = legal && inn.legalBalls % 6 === 0;
  if (overDone) [inn.striker, inn.nonStriker] = [inn.nonStriker, inn.striker];
  inn.bowler = ball.bowler;
  if (overDone && inn.overRuns >= BIG_OVER) note(inn, { kind: 'bigover', runs: inn.overRuns, bowler: ball.bowler });

  return settleInnings(state, inn, overDone);
}

const BIG_OVER = 15;

/**
 * Adds a moment, stamped with the over and score it happened at.
 * @param {Innings} inn
 * @param {import('../types/cricket.js').Moment} moment
 */
const note = (inn, moment) => inn.moments.push({ ...moment, at: oversText(inn.legalBalls), score: `${inn.runs}/${inn.wickets}` });

/**
 * Fifties, hundreds, team fifties and big stands: whichever this ball carried past.
 * @param {Innings} inn
 * @param {import('../types/cricket.js').Batter} batter
 * @param {{ runs: number, total: number, stand: number }} before
 */
function noteMilestones(inn, batter, before) {
  for (const [mark, kind] of /** @type {[number, string][]} */ ([[50, 'fifty'], [100, 'hundred']])) {
    if (before.runs < mark && batter.runs >= mark) note(inn, { kind, player: batter.name, balls: batter.balls });
  }
  if (Math.floor(inn.runs / 50) > Math.floor(before.total / 50)) note(inn, { kind: 'team', runs: Math.floor(inn.runs / 50) * 50 });
  if (before.stand < 50 && inn.partnership.runs >= 50) {
    note(inn, { kind: 'partnership', runs: inn.partnership.runs, pair: inn.partnership.pair });
  }
}

/**
 * @param {Innings} inn
 * @param {string} name
 * @param {number | null} [wicket] the wicket that ended the stand, if one did
 */
function leaveCrease(inn, name, wicket = null) {
  if (inn.striker === name) inn.striker = null;
  if (inn.nonStriker === name) inn.nonStriker = null;
  if (inn.partnership.runs || inn.partnership.balls) inn.partnerships.push({ ...inn.partnership, wicket });
  inn.partnership = { runs: 0, balls: 0 };
}

/**
 * @param {Innings} inn
 * @param {string} name
 * @param {string} howOut
 */
function fallOfWicket(inn, name, howOut) {
  const out = batter(inn, name);
  out.out = true;
  out.howOut = howOut;
  inn.wickets += 1;
  inn.fallOfWickets.push({ wicket: inn.wickets, runs: inn.runs, overs: oversText(inn.legalBalls), player: name });
  leaveCrease(inn, name, inn.wickets);
}

/**
 * Brings the figures up to date and decides whether the innings, or the match, is over.
 * @param {MatchState} state
 * @param {Innings} inn
 * @param {boolean} overDone
 */
function settleInnings(state, inn, overDone) {
  inn.overs = oversText(inn.legalBalls);
  inn.runRate = rate(inn.runs, inn.legalBalls);
  inn.ballsRemaining = Math.max(inn.maxOvers * 6 - inn.legalBalls, 0);
  if (inn.target != null) {
    inn.requiredRuns = Math.max(inn.target - inn.runs, 0);
    inn.requiredRate = inn.requiredRuns ? rate(inn.requiredRuns, inn.ballsRemaining) : 0;
  }

  const wasComplete = inn.complete;
  inn.complete = inn.wickets >= inn.maxWickets || inn.ballsRemaining === 0 ||
    (inn.target != null && inn.runs >= inn.target);

  if ((overDone || inn.complete) && !wasComplete && inn.overNumber && inn.lastOver?.over !== inn.overNumber) {
    inn.lastOver = { over: inn.overNumber, runs: inn.overRuns, bowler: inn.bowler };
    inn.overRunsList.push(inn.lastOver);
  }

  // Every second innings ends a match, or a super over that may need another.
  if (inn.complete && !wasComplete && inn.innings % 2 === 0) {
    if (state.superOver && inn.runs === /** @type {number} */ (inn.target) - 1) {
      state.superOvers = (state.superOvers ?? 0) + 1;
    } else {
      state.complete = true;
      state.result = resultText(state);
    }
  }
  return state;
}

/**
 * Things that happen between deliveries. Balls go to applyBall.
 * @param {MatchState | null | undefined} state
 * @param {MatchEvent} event
 * @returns {any} the new state, or what was passed in if the event does not apply
 */
export function applyEvent(state, event) {
  if (!event.type || event.type === 'ball') return applyBall(state, event); // the generator sets no type
  // Before a ball is bowled a match can be called off, shortened by rain, or given a bowler.
  if (!state && ['status', 'revise', 'over_start'].includes(event.type)) state = newMatchState(event.run);
  if (!state || event.run !== state.run) return state;
  if (event.type === 'over_start') {
    state.nextOver = { innings: event.innings, over: event.over, bowler: event.bowler };
    const inn = state.innings[event.innings - 1];
    if (inn && inn.overNumber === event.over) inn.bowler = event.bowler; // a change during the over
    return state;
  }
  if (event.type === 'status' && event.status === 'abandoned') {
    state.complete = state.abandoned = true;
    state.result = 'Match abandoned';
    return state;
  }
  if (event.type === 'revise') {
    state.maxOvers = event.maxOvers;
    const inn = state.innings.at(-1);
    if (inn && !inn.complete) {
      inn.maxOvers = event.maxOvers;
      if (event.target != null && inn.target != null) inn.target = event.target;
      return settleInnings(state, inn, false);
    }
    // Between innings: the new target waits for the chase to begin.
    if (event.target != null) state.nextTarget = event.target;
    return state;
  }
  const inn = state.innings[event.innings - 1];
  if (!inn) return state;
  if (event.type === 'penalty') {
    inn.runs += event.runs;
    inn.extras.penalty += event.runs;
    inn.extras.total += event.runs;
    return settleInnings(state, inn, false);
  }
  if (event.type === 'retire') {
    if (event.kind === 'hurt') {
      batter(inn, event.player).retired = true;
      leaveCrease(inn, event.player);
      return state;
    }
    fallOfWicket(inn, event.player, event.kind === 'timedout' ? 'timed out' : 'retired out');
    return settleInnings(state, inn, false);
  }
  return state;
}

/** @param {MatchState} state */
function resultText(state) {
  if (state.innings.length > 2) return `Match tied (${superOverWinner(state)} won the Super Over)`;
  const [first, second] = state.innings;
  if (second.runs >= /** @type {number} */ (second.target)) {
    const left = second.maxWickets - second.wickets;
    return `${second.battingTeam} won by ${left} wicket${left === 1 ? '' : 's'}`;
  }
  const margin = /** @type {number} */ (second.target) - 1 - second.runs;
  if (margin === 0) return 'Match tied';
  return `${first.battingTeam} won by ${margin} run${margin === 1 ? '' : 's'}`;
}

/** @param {MatchState} match */
const superOverWinner = ({ innings }) => {
  const [first, second] = innings.slice(-2);
  return second.runs >= /** @type {number} */ (second.target) ? second.battingTeam : first.battingTeam;
};

/**
 * The winning team, or null for a tie, no result, or a match still going.
 * @param {MatchState | null | undefined} state
 */
export function winnerOf(state) {
  if (!state?.complete || state.abandoned || state.innings.length < 2) return null;
  const [first, second] = state.innings.slice(-2);
  if (second.runs >= /** @type {number} */ (second.target)) return second.battingTeam;
  return second.runs === /** @type {number} */ (second.target) - 1 ? null : first.battingTeam;
}

/**
 * A finished match's result as facts, for wording in any language. Null while it is going.
 * @param {MatchState | null | undefined} state
 */
export function outcomeOf(state) {
  if (!state?.complete) return null;
  if (state.abandoned) return { key: 'abandoned' };
  const team = winnerOf(state);
  if (!team) return { key: 'tied' };
  if (state.innings.length > 2) return { key: 'superOver', team };
  const [first, second] = state.innings;
  return team === second.battingTeam
    ? { key: 'byWickets', team, count: (second.maxWickets ?? MAX_WICKETS) - second.wickets }
    : { key: 'byRuns', team, count: (second.target ?? first.runs + 1) - 1 - second.runs };
}

/**
 * "1st innings", "2nd innings", then "Super Over", "Super Over 2"…
 * @param {number} n
 */
export const inningsName = (n) =>
  (n <= 2 ? `${n === 1 ? '1st' : '2nd'} innings` : `Super Over${n > 4 ? ` ${Math.ceil((n - 2) / 2)}` : ''}`);

/**
 * The next over that has not started. Only a repeating channel has a next match; otherwise null
 * once there is nothing left to predict.
 * @param {MatchState | null | undefined} state
 */
export function openOver(state, repeats = true) {
  if (!state) return { run: 1, innings: 1, over: 1 };
  // An over is closed once its bowler has been named, even before the first ball.
  const named = (/** @type {number} */ innings) => (state.nextOver?.innings === innings ? state.nextOver.over : 0);
  if (!state.innings.length) return { run: state.run, innings: 1, over: named(1) + 1 };
  const nextMatch = repeats ? { run: state.run + 1, innings: 1, over: 1 } : null;
  if (state.complete) return nextMatch;
  const inn = /** @type {Innings} */ (state.innings.at(-1));
  const started = Math.max(inn.overNumber, named(inn.innings));
  if (!inn.complete && started < (inn.maxOvers ?? MAX_OVERS)) {
    return { run: state.run, innings: inn.innings, over: started + 1 };
  }
  // The second innings, or the second half of a super over, follows; after that another
  // super over if it is still level, and otherwise the next match.
  if (inn.innings % 2 === 1 || inn.innings < 2 + 2 * (state.superOvers ?? 0)) {
    return { run: state.run, innings: inn.innings + 1, over: named(inn.innings + 1) + 1 };
  }
  return nextMatch;
}

/** @param {MatchState | null | undefined} state */
export const currentInnings = (state) => state?.innings.at(-1) ?? null;

/**
 * @param {MatchEvent[]} events
 * @param {MatchState | null} [state]
 * @returns {any}
 */
export const buildState = (events, state = null) => events.reduce(applyEvent, state);
