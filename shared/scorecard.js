// Pure scorecard reducer: a match state is nothing but the balls applied to it.
// Used by the server, the simulator and the browser, so all three always agree.

export const MAX_OVERS = 20;
export const MAX_WICKETS = 10;

export const newMatchState = (run = 1) => ({ run, innings: [], result: null, complete: false });

export const oversText = (legalBalls) => `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
export const rate = (runs, legalBalls) => (legalBalls ? Math.round((runs * 600) / legalBalls) / 100 : 0);

const newInnings = (ball) => ({
  innings: ball.innings,
  battingTeam: ball.battingTeam,
  bowlingTeam: ball.bowlingTeam,
  target: ball.target ?? null,
  runs: 0,
  wickets: 0,
  legalBalls: 0,
  deliveries: 0,
  overs: '0.0',
  runRate: 0,
  extras: { wide: 0, noball: 0, bye: 0, legbye: 0, total: 0 },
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
  fallOfWickets: [],
  requiredRuns: null,
  ballsRemaining: MAX_OVERS * 6,
  requiredRate: null,
  complete: false,
});

const batter = (inn, name) => {
  inn.batters[name] ??= {
    name, order: Object.keys(inn.batters).length + 1,
    runs: 0, balls: 0, fours: 0, sixes: 0, out: false, howOut: null,
  };
  return inn.batters[name];
};

const bowlerRec = (inn, name) => {
  inn.bowlers[name] ??= { name, legalBalls: 0, overs: '0.0', runs: 0, wickets: 0, economy: 0 };
  return inn.bowlers[name];
};

const dismissalText = (w, bowler) => {
  switch (w.kind) {
    case 'bowled': return `b ${bowler}`;
    case 'lbw': return `lbw b ${bowler}`;
    case 'caught': return `c ${w.fielder} b ${bowler}`;
    case 'stumped': return `st ${w.fielder} b ${bowler}`;
    case 'runout': return `run out (${w.fielder})`;
    default: return w.kind;
  }
};

/** Runs physically completed between the wickets; odd means the batters swapped ends. */
const runsRun = (ball) => {
  if (ball.extraType === 'wide') return ball.extras - 1;
  if (ball.extraType === 'bye' || ball.extraType === 'legbye') return ball.extras;
  return ball.runs;
};

export const ballLabel = (ball) => {
  if (ball.wicket) return 'W';
  if (ball.extraType === 'wide') return `${ball.extras}wd`;
  if (ball.extraType === 'noball') return `${ball.total}nb`;
  if (ball.extraType) return `${ball.extras}${ball.extraType === 'bye' ? 'b' : 'lb'}`;
  return String(ball.runs);
};

/** Applies one ball, mutating and returning `state`. A ball from a newer run starts a fresh match. */
export function applyBall(state, ball) {
  if (!state || ball.run !== state.run) state = newMatchState(ball.run);

  let inn = state.innings[ball.innings - 1];
  if (!inn) {
    inn = state.innings[ball.innings - 1] = newInnings(ball);
  }

  if (ball.over !== inn.overNumber) {
    inn.overNumber = ball.over;
    inn.overRuns = 0;
    inn.thisOver = [];
  }

  const striker = batter(inn, ball.striker);
  batter(inn, ball.nonStriker);
  const bowler = bowlerRec(inn, ball.bowler);

  const wide = ball.extraType === 'wide';
  const legal = !wide && ball.extraType !== 'noball';
  const total = ball.runs + ball.extras;

  inn.runs += total;
  inn.overRuns += total;
  inn.deliveries += 1;
  if (legal) {
    inn.legalBalls += 1;
    bowler.legalBalls += 1;
  }
  if (ball.extraType) {
    inn.extras[ball.extraType] += ball.extras;
    inn.extras.total += ball.extras;
  }

  striker.runs += ball.runs;
  if (!wide) striker.balls += 1;
  if (ball.runs === 4) striker.fours += 1;
  if (ball.runs === 6) striker.sixes += 1;

  // Byes and leg byes are not charged to the bowler.
  bowler.runs += ball.runs + (wide || ball.extraType === 'noball' ? ball.extras : 0);
  bowler.overs = oversText(bowler.legalBalls);
  bowler.economy = rate(bowler.runs, bowler.legalBalls);

  inn.partnership.runs += total;
  if (!wide) inn.partnership.balls += 1;

  let onStrike = ball.striker;
  let offStrike = ball.nonStriker;
  if (runsRun(ball) % 2 === 1) [onStrike, offStrike] = [offStrike, onStrike];

  if (ball.wicket) {
    const out = batter(inn, ball.wicket.playerOut);
    out.out = true;
    out.howOut = dismissalText(ball.wicket, ball.bowler);
    inn.wickets += 1;
    if (ball.wicket.kind !== 'runout') bowler.wickets += 1;
    inn.fallOfWickets.push({
      wicket: inn.wickets, runs: inn.runs, overs: oversText(inn.legalBalls), player: out.name,
    });
    inn.partnership = { runs: 0, balls: 0 };
    if (onStrike === out.name) onStrike = null;
    if (offStrike === out.name) offStrike = null;
  }

  inn.thisOver.push(ballLabel(ball));
  const overDone = legal && inn.legalBalls % 6 === 0;
  if (overDone) [onStrike, offStrike] = [offStrike, onStrike];

  inn.striker = onStrike;
  inn.nonStriker = offStrike;
  inn.bowler = ball.bowler;
  inn.overs = oversText(inn.legalBalls);
  inn.runRate = rate(inn.runs, inn.legalBalls);
  inn.ballsRemaining = MAX_OVERS * 6 - inn.legalBalls;

  if (inn.target != null) {
    inn.requiredRuns = Math.max(inn.target - inn.runs, 0);
    inn.requiredRate = inn.requiredRuns ? rate(inn.requiredRuns, inn.ballsRemaining) : 0;
  }

  inn.complete =
    inn.wickets >= MAX_WICKETS || inn.ballsRemaining === 0 ||
    (inn.target != null && inn.runs >= inn.target);

  if (overDone || inn.complete) {
    const summary = { over: ball.over, runs: inn.overRuns, bowler: ball.bowler };
    inn.lastOver = summary;
    inn.overRunsList.push(summary);
  }

  if (inn.complete && ball.innings === 2) {
    state.complete = true;
    state.result = resultText(state);
  }
  return state;
}

function resultText({ innings: [first, second] }) {
  if (second.runs >= second.target) {
    const left = MAX_WICKETS - second.wickets;
    return `${second.battingTeam} won by ${left} wicket${left === 1 ? '' : 's'}`;
  }
  const margin = second.target - 1 - second.runs;
  if (margin === 0) return 'Match tied';
  return `${first.battingTeam} won by ${margin} run${margin === 1 ? '' : 's'}`;
}

/** The winning team, or null for a tie, no result, or a match still going. */
export function winnerOf(state) {
  if (!state?.complete || state.abandoned || state.innings.length < 2) return null;
  const [first, second] = state.innings.slice(-2);
  if (second.runs >= second.target) return second.battingTeam;
  return second.runs === second.target - 1 ? null : first.battingTeam;
}

export const currentInnings = (state) => state?.innings.at(-1) ?? null;

export const buildState = (balls, state = null) => balls.reduce(applyBall, state);
