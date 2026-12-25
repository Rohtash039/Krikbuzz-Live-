// Every number here is computed from the scorecard or the stored balls, and every answer says
// which innings it is about.
import { rate, oversText, inningsName, MAX_OVERS } from '../../../../shared/scorecard.js';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const list = (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0]);
const label = (inn) => `${inn.battingTeam} (${inningsName(inn.innings)})`;
const score = (inn) => `${label(inn)}: ${inn.runs}/${inn.wickets} in ${inn.overs} overs`;
const strikeRate = (b) => (b.balls ? ((b.runs * 100) / b.balls).toFixed(1) : '0.0');
const each = (innings, fn) => innings.map(fn).join(' ');

const batters = (innings) => innings.flatMap((i) => Object.values(i.batters).map((b) => ({ ...b, team: i.battingTeam, inn: i })));
const bowlers = (innings) => innings.flatMap((i) => Object.values(i.bowlers).map((b) => ({ ...b, team: i.bowlingTeam, inn: i })));
const who = (p) => `${p.name} (${p.team}, ${inningsName(p.inn.innings)})`;

/** Everyone level for first place. */
/**
 * @param {any[]} rows
 * @param {(row: any) => number} value
 * @param {(a: any, b: any) => number} [tiebreak]
 */
function leaders(rows, value, tiebreak = () => 0) {
  const sorted = [...rows].sort((a, b) => value(b) - value(a) || tiebreak(a, b));
  return sorted.filter((r) => value(r) === value(sorted[0]) && tiebreak(r, sorted[0]) === 0);
}

const ballsOf = (ctx, inn) => ctx.balls.filter((b) => b.innings === inn.innings);
const tally = (balls) => ({ runs: balls.reduce((n, b) => n + b.total, 0), wickets: balls.filter((b) => b.wicket).length });
const isDot = (b) => b.legal && b.total === 0;

/** @returns {any[]} */
function partnerships(balls, inn) {
  const found = [];
  /** @type {any} */
  let stand = null;
  for (const b of balls) {
    stand ??= { runs: 0, balls: 0, pair: [b.striker, b.nonStriker], inn };
    stand.runs += b.total;
    if (b.extraType !== 'wide') stand.balls += 1;
    if (b.wicket) {
      found.push(stand);
      stand = null;
    }
  }
  if (stand) found.push(stand);
  return found;
}

const describeBall = (b) => {
  if (b.wicket) return `${b.wicket.playerOut} was out (${b.wicket.kind === 'runout' ? 'run out' : b.wicket.kind})`;
  if (b.extraType) return `${plural(b.total, 'run')} from a ${{ wide: 'wide', noball: 'no ball', bye: 'bye', legbye: 'leg bye' }[b.extraType]}`;
  return b.runs ? plural(b.runs, 'run') : 'no run';
};

/** Runs and wickets in one over of one innings, or why there are none. */
function overReport(ctx, inn, over, ofWickets) {
  const balls = ballsOf(ctx, inn).filter((b) => b.over === over);
  if (!balls.length) return `Over ${over} has not been bowled in the ${inningsName(inn.innings)}.`;
  const inPlay = !inn.complete && inn.overNumber === over && !(inn.lastOver?.over === over);
  const where = `${inningsName(inn.innings)}, over ${over}${inPlay ? ' (in play)' : ''}`;
  if (ofWickets) {
    const out = balls.filter((b) => b.wicket).map((b) => b.wicket.playerOut);
    return out.length ? `${where}: ${plural(out.length, 'wicket')} (${list(out)}).` : `${where}: no wicket fell.`;
  }
  return `${where}: ${plural(tally(balls).runs, 'run')}, bowled by ${balls[0].bowler}.`;
}

function scoreAt(ctx, inn, overs) {
  if (inn.legalBalls < overs * 6 && !inn.complete) {
    return `${label(inn)} have only bowled ${oversText(inn.legalBalls)} overs so far.`.replace('have only bowled', 'have faced only');
  }
  const { runs, wickets } = tally(ballsOf(ctx, inn).filter((b) => b.over <= overs));
  const short = inn.legalBalls < overs * 6;
  return `${label(inn)} were ${runs}/${wickets} after ${short ? `${inn.overs} overs, when the innings ended` : plural(overs, 'over')}.`;
}

export const ANSWERS = {
  score: ({ innings, state }) => `${innings.map(score).join('; ')}.${state.result ? ` ${state.result}.` : ''}`,

  result: ({ state }) => (state.result
    ? `${state.result}.`
    : `No result yet. ${state.innings.map(score).join('; ')}.`),

  top_scorer({ innings }) {
    const top = leaders(batters(innings), (b) => b.runs, (a, b) => a.balls - b.balls);
    if (!top.length || !top[0].runs) return 'No runs have been scored by a batter yet.';
    return `${list(top.map(who))} ${top.length > 1 ? 'are the top scorers' : 'is the top scorer'} with ${plural(top[0].runs, 'run')} off ${plural(top[0].balls, 'ball')}.`;
  },

  top_bowler({ innings }) {
    const top = leaders(bowlers(innings), (b) => b.wickets, (a, b) => a.runs - b.runs);
    if (!top.length || !top[0].wickets) return 'No bowler has taken a wicket yet.';
    return `${list(top.map(who))} ${top.length > 1 ? 'lead' : 'leads'} the bowling with ${plural(top[0].wickets, 'wicket')} for ${plural(top[0].runs, 'run')}.`;
  },

  economy({ innings }, { players: [player] }) {
    const all = bowlers(innings);
    const line = (b) => `${who(b)}: economy ${b.economy.toFixed(2)} (${b.overs} overs, ${plural(b.runs, 'run')})`;
    if (player) {
      const theirs = all.filter((b) => b.name === player);
      return theirs.length ? `${theirs.map(line).join('; ')}.` : `${player} has not bowled.`;
    }
    const full = all.filter((b) => b.legalBalls >= 6);
    if (!full.length) return 'No bowler has completed an over yet.';
    const best = leaders(full, (b) => -b.economy);
    return `Best economy (at least one over): ${best.map(line).join('; ')}.`;
  },

  strike_rate({ innings, current }, { players: [player], concepts }) {
    const all = batters(innings);
    const line = (b) => `${who(b)} has a strike rate of ${strikeRate(b)} (${plural(b.runs, 'run')} off ${plural(b.balls, 'ball')})`;
    let chosen;
    if (player) chosen = all.filter((b) => b.name === player);
    else if (concepts.has('SCORER')) chosen = leaders(all, (b) => b.runs, (a, b) => a.balls - b.balls);
    else if (concepts.has('TOP') || concepts.has('WHO')) {
      chosen = leaders(all.filter((b) => b.balls >= 10), (b) => b.runs / b.balls);
      if (!chosen.length) return 'No batter has faced 10 balls yet.';
      return `Best strike rate (at least 10 balls): ${chosen.map(line).join('; ')}.`;
    } else chosen = all.filter((b) => b.inn === current && b.name === current.striker);
    return chosen.length ? `${chosen.map(line).join('; ')}.` : 'That batter has not faced a ball.';
  },

  most_sixes: (ctx) => most(ctx, 'sixes'),
  most_fours: (ctx) => most(ctx, 'fours'),
  sixes: ({ innings }) => each(innings, (i) => `${label(i)}: ${plural(sum(i, 'sixes'), 'six').replace('sixs', 'sixes')}.`),
  fours: ({ innings }) => each(innings, (i) => `${label(i)}: ${plural(sum(i, 'fours'), 'four')}.`),
  boundaries: ({ innings }) => each(innings, (i) => `${label(i)}: ${plural(sum(i, 'fours'), 'four')} and ${plural(sum(i, 'sixes'), 'six').replace('sixs', 'sixes')}.`),

  player({ innings }, { players: [player] }) {
    const lines = batters(innings).filter((b) => b.name === player).map((b) =>
      `${who(b)} has ${plural(b.runs, 'run')} off ${plural(b.balls, 'ball')} (${b.fours} fours, ${b.sixes} sixes, strike rate ${strikeRate(b)}), ${b.out ? `out ${b.howOut}` : 'not out'}.`);
    for (const b of bowlers(innings).filter((x) => x.name === player)) {
      lines.push(`${who(b)} has bowled ${b.overs} overs, ${plural(b.wickets, 'wicket')} for ${plural(b.runs, 'run')} (economy ${b.economy.toFixed(2)}).`);
    }
    return lines.join(' ') || `${player} has not batted or bowled in this match so far.`;
  },

  matchup(ctx, { players: [a, b] }) {
    const inns = new Set(ctx.innings.map((i) => i.innings));
    const facing = (batter, bowler) => ctx.balls.filter((x) => inns.has(x.innings) && x.striker === batter && x.bowler === bowler);
    const [batter, bowler] = facing(a, b).length ? [a, b] : [b, a];
    const balls = facing(batter, bowler);
    if (!balls.length) return `${a} and ${b} have not faced each other in this match.`;
    const faced = balls.filter((x) => x.extraType !== 'wide');
    const runs = balls.reduce((n, x) => n + x.runs, 0);
    const out = balls.some((x) => x.wicket && x.wicket.kind !== 'runout' && x.wicket.playerOut === batter);
    return `In the ${inningsName(balls[0].innings)}, ${batter} has ${plural(runs, 'run')} off ${plural(faced.length, 'ball')} against ${bowler}${out ? ', who got them out' : ''}.`;
  },

  compare: ({ state }) => (state.innings.length < 2
    ? `Only one side has batted so far. ${score(state.innings[0])}.`
    : state.innings.map((i) => `${score(i)}, run rate ${i.runRate}, ${sum(i, 'fours')} fours, ${sum(i, 'sixes')} sixes`).join('; ') + '.'),

  wickets({ innings }) {
    return each(innings, (i) => {
      const fallen = i.fallOfWickets.map((w) => `${w.player} (${w.runs}/${w.wicket})`);
      return `${label(i)} have lost ${plural(i.wickets, 'wicket')}${fallen.length ? `: ${list(fallen)}` : ''}.`;
    });
  },

  wickets_left: ({ current }) => `${label(current)} have ${plural(current.maxWickets - current.wickets, 'wicket')} left.`,

  last_wicket({ innings }) {
    const inn = [...innings].reverse().find((i) => i.fallOfWickets.length);
    if (!inn) return 'No wicket has fallen yet.';
    const w = inn.fallOfWickets.at(-1);
    const b = inn.batters[w.player];
    return `The last wicket was ${w.player}, ${b.howOut}, for ${plural(b.runs, 'run')}. ${label(inn)} were ${w.runs}/${w.wicket} after ${w.overs} overs.`;
  },

  last_over({ current }) {
    const over = current.lastOver;
    return over
      ? `${inningsName(current.innings)}, over ${over.over}, bowled by ${over.bowler}, went for ${plural(over.runs, 'run')}.`
      : `No over has been completed in the ${inningsName(current.innings)} yet.`;
  },

  this_over: ({ current }) => `${inningsName(current.innings)}, over ${current.overNumber}: ${current.thisOver.join(' ')} (${plural(current.overRuns, 'run')}).`,

  over_runs(ctx, { overNo }) {
    const length = ctx.state.maxOvers ?? MAX_OVERS;
    if (overNo < 1 || overNo > length) return `An innings has ${length} overs.`;
    return each(ctx.innings, (i) => overReport(ctx, i, overNo, false));
  },

  wickets_in_over(ctx, { overNo, concepts }) {
    if (overNo != null) return each(ctx.innings, (i) => overReport(ctx, i, overNo, true));
    const { current } = ctx;
    const over = concepts.has('LAST') ? current.lastOver?.over : current.overNumber;
    return over ? overReport(ctx, current, over, true) : `No over has been completed in the ${inningsName(current.innings)} yet.`;
  },

  best_over({ innings }) {
    const overs = innings.flatMap((i) => i.overRunsList.map((o) => ({ ...o, inn: i })));
    if (!overs.length) return 'No over has been completed yet.';
    return leaders(overs, (o) => o.runs)
      .map((o) => `The most expensive over was over ${o.over} of the ${inningsName(o.inn.innings)}: ${plural(o.runs, 'run')}, bowled by ${o.bowler}.`)
      .join(' ');
  },

  score_after(ctx, { afterOvers }) {
    const length = ctx.state.maxOvers ?? MAX_OVERS;
    if (afterOvers < 1 || afterOvers > length) return `An innings has ${length} overs.`;
    return each(ctx.innings, (i) => scoreAt(ctx, i, afterOvers));
  },

  powerplay(ctx) {
    return each(ctx.innings, (i) => {
      const { runs, wickets } = tally(ballsOf(ctx, i).filter((b) => b.over <= 6));
      const running = i.legalBalls < 36 && !i.complete ? ` so far (${i.overs} overs)` : '';
      return `${label(i)} powerplay: ${runs}/${wickets}${running}.`;
    });
  },

  last_ball(ctx) {
    const balls = ballsOf(ctx, ctx.current);
    const b = balls.at(-1);
    return `Last ball, ${inningsName(b.innings)}, ${b.over - 1}.${b.ball}: ${b.bowler} to ${b.striker}, ${describeBall(b)}.`;
  },

  dot_balls(ctx, { players: [player], concepts }) {
    const balls = ctx.innings.flatMap((i) => ballsOf(ctx, i)).filter(isDot);
    if (player) {
      const bowled = balls.filter((b) => b.bowler === player).length;
      const faced = balls.filter((b) => b.striker === player).length;
      return `${player} has bowled ${plural(bowled, 'dot ball')} and faced ${faced} in this match.`;
    }
    if (concepts.has('TOP') || concepts.has('WHO') || concepts.has('BOWLER')) {
      const counts = Object.entries(balls.reduce((m, b) => ({ ...m, [b.bowler]: (m[b.bowler] ?? 0) + 1 }), {}));
      if (!counts.length) return 'No dot balls have been bowled yet.';
      const most = Math.max(...counts.map(([, n]) => n));
      return `${list(counts.filter(([, n]) => n === most).map(([name]) => name))} bowled the most dot balls: ${most}.`;
    }
    return each(ctx.innings, (i) => `${label(i)}: ${plural(ballsOf(ctx, i).filter(isDot).length, 'dot ball')}.`);
  },

  highest_partnership(ctx) {
    const all = ctx.innings.flatMap((i) => partnerships(ballsOf(ctx, i), i));
    return leaders(all, (p) => p.runs)
      .map((p) => `The highest partnership is ${plural(p.runs, 'run')} off ${plural(p.balls, 'ball')}, between ${list(p.pair)} (${p.inn.battingTeam}, ${inningsName(p.inn.innings)}).`)
      .join(' ');
  },

  partnership({ current }) {
    const at = [current.striker, current.nonStriker].filter(Boolean);
    return `The current partnership${at.length === 2 ? ` between ${list(at)}` : ''} is ${plural(current.partnership.runs, 'run')} off ${plural(current.partnership.balls, 'ball')} (${current.battingTeam}, ${inningsName(current.innings)}).`;
  },

  required({ state }) {
    const current = state.innings.at(-1);
    if (state.result) return `${state.result}.`;
    if (current.target == null) return `It is still the 1st innings, so there is no target yet. ${score(current)}.`;
    return `${current.battingTeam} need ${plural(current.requiredRuns, 'run')} from ${plural(current.ballsRemaining, 'ball')} to reach ${current.target}, a required rate of ${current.requiredRate}.`;
  },

  run_rate: ({ innings }) => each(innings, (i) => `${label(i)}: run rate ${rate(i.runs, i.legalBalls)} (${i.runs} from ${i.overs} overs).`),

  overs_left: ({ current }) => `${label(current)}: ${plural(current.ballsRemaining, 'ball')} left (${oversText(current.ballsRemaining)} overs).`,

  current_batters({ current }) {
    const names = [current.striker, current.nonStriker].filter(Boolean);
    if (!names.length) return 'No batters are at the crease right now.';
    return `At the crease for ${current.battingTeam}: ${list(names.map((n) => `${n} ${current.batters[n]?.runs ?? 0} (${current.batters[n]?.balls ?? 0})`))}.`;
  },

  on_strike({ current }) {
    const b = current.batters[current.striker];
    return b ? `${b.name} is on strike with ${plural(b.runs, 'run')} off ${plural(b.balls, 'ball')} (${current.battingTeam}, ${inningsName(current.innings)}).` : 'A new batter is on the way.';
  },

  current_bowler({ current }) {
    const b = current.bowlers[current.bowler];
    return `${b.name} is bowling for ${current.bowlingTeam}: ${b.overs} overs, ${plural(b.wickets, 'wicket')} for ${plural(b.runs, 'run')}.`;
  },

  extras({ innings }, { concepts }) {
    const detail = (e) => `(${e.wide} wides, ${e.noball} no balls, ${e.bye} byes, ${e.legbye} leg byes)`;
    return each(innings, (i) => (concepts.has('CONCEDED')
      ? `${i.bowlingTeam} conceded ${i.extras.total} extras in the ${inningsName(i.innings)} ${detail(i.extras)}.`
      : `${label(i)}: ${i.extras.total} extras ${detail(i.extras)}.`));
  },

  last_overs(ctx, { lastOvers }) {
    const { current } = ctx;
    const overs = current.overRunsList.slice(-Math.max(lastOvers, 0));
    if (!overs.length) return `No over has been completed in the ${inningsName(current.innings)} yet.`;
    const [from, to] = [overs[0].over, overs.at(-1).over];
    const { wickets } = tally(ballsOf(ctx, current).filter((b) => b.over >= from && b.over <= to));
    const runs = overs.reduce((n, o) => n + o.runs, 0);
    return `${label(current)}, last ${plural(overs.length, 'completed over')} (${from} to ${to}): ${plural(runs, 'run')}, ${plural(wickets, 'wicket')}.`;
  },

  most_conceded({ innings }) {
    const top = leaders(bowlers(innings), (b) => b.runs);
    if (!top.length) return 'Nobody has bowled yet.';
    return `${list(top.map(who))} ${top.length > 1 ? 'have' : 'has'} conceded the most runs: ${top[0].runs} from ${top[0].overs} overs.`;
  },

  run_outs({ innings }) {
    const out = batters(innings).filter((b) => b.howOut?.startsWith('run out'));
    return out.length
      ? `${out.map((b) => `${who(b)} was ${b.howOut.replace('(', 'by ').replace(')', '')}`).join('; ')}.`
      : 'Nobody has been run out.';
  },

  fifties: (ctx) => reached(ctx, 50, 'fifty'),
  hundreds: (ctx) => reached(ctx, 100, 'a hundred'),

  most_boundaries({ innings }) {
    const value = (b) => b.fours + b.sixes;
    const top = leaders(batters(innings), value);
    if (!top.length || !value(top[0])) return 'No boundaries have been hit yet.';
    return `${list(top.map(who))} ${top.length > 1 ? 'have' : 'has'} the most boundaries: ${value(top[0])} (fours and sixes).`;
  },
};

function reached({ innings }, mark, name) {
  const got = batters(innings).filter((b) => b.runs >= mark);
  return got.length
    ? `${list(got.map((b) => `${who(b)} with ${b.runs} off ${b.balls}`))} reached ${name}.`
    : `No batter has reached ${name} yet.`;
}

const sum = (inn, key) => Object.values(inn.batters).reduce((n, b) => n + b[key], 0);

function most({ innings }, key) {
  const top = leaders(batters(innings), (b) => b[key]);
  if (!top.length || !top[0][key]) return `No ${key} have been hit yet.`;
  return `${list(top.map(who))} ${top.length > 1 ? 'have' : 'has'} the most ${key}: ${top[0][key]}.`;
}
