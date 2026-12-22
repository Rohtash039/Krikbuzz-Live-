// Each query says exactly which concepts and names it can account for. A question matches the
// first query that needs what it has and allows everything else in it.

const q = (name, need, allow = '', extra = {}) => ({
  name,
  need: need ? need.split(' ').map((group) => group.split('|')) : [],
  allow: new Set(allow.split(' ').filter(Boolean)),
  players: [0, 0],
  over: false,
  after: false,
  lastN: false,
  ...extra,
});

export const INTENTS = [
  q('matchup', 'COMPARE|RUNS|SCORE|OUT', 'COMPARE RUNS SCORE OUT BALL BOWLER BATTER SIX FOUR WHO', { players: [2, 2] }),
  q('compare', 'COMPARE', 'SCORE RUNS WICKET'),
  q('strike_rate', 'STRIKE_RATE', 'TOP SCORER BATTER WHO CURRENT RUNS SCORE', { players: [0, 1] }),
  q('economy', 'ECONOMY', 'TOP BOWLER WHO CURRENT RATE', { players: [0, 1] }),
  q('dot_balls', 'DOT', 'BALL TOP BOWLER WHO CURRENT', { players: [0, 1] }),
  q('highest_partnership', 'PARTNERSHIP TOP', 'RUNS SCORE WHO'),
  q('partnership', 'PARTNERSHIP', 'CURRENT RUNS SCORE'),
  q('wickets_in_over', 'WICKET', 'OVER LAST CURRENT FALL OUT WHO BOWLER', {
    over: 'optional',
    when: (p) => p.overNo != null || (p.concepts.has('OVER') && (p.concepts.has('LAST') || p.concepts.has('CURRENT'))),
  }),
  q('over_runs', '', 'RUNS SCORE BOWLER WHO CONCEDED', { over: 'required' }),
  q('powerplay', 'POWERPLAY', 'SCORE RUNS WICKET OVER'),
  q('last_overs', '', 'RUNS SCORE WICKET OVER CONCEDED', { lastN: true }),
  q('score_after', '', 'SCORE RUNS WICKET OVER', { after: true }),
  q('best_over', 'TOP OVER', 'RUNS SCORE BOWLER WHO CONCEDED'),
  q('last_over', 'LAST OVER', 'RUNS SCORE BOWLER WHO CONCEDED'),
  q('most_conceded', 'CONCEDED TOP BOWLER|WHO', 'RUNS BOWLER WHO CURRENT'),
  q('this_over', 'CURRENT OVER', 'RUNS SCORE BALL'),
  q('last_ball', 'LAST BALL', 'WHO RUNS SCORE BOWLER BATTER'),
  q('last_wicket', 'LAST WICKET|OUT', 'WHO FALL BATTER BOWLER OUT WICKET'),
  q('required', 'NEED', 'RUNS WIN BALL RATE SCORE CURRENT OVER'),
  q('run_rate', 'RATE', 'RUNS CURRENT SCORE'),
  q('overs_left', 'LEFT OVER|BALL', 'CURRENT'),
  q('wickets_left', 'LEFT WICKET', 'FALL'),
  q('top_bowler', 'TOP WICKET|BOWLER', 'WHO CURRENT WICKET BOWLER'),
  q('run_outs', 'RUNOUT', 'WHO OUT BATTER WICKET'),
  q('fifties', 'FIFTY', 'WHO BATTER SCORE RUNS'),
  q('hundreds', 'HUNDRED', 'WHO BATTER SCORE RUNS'),
  q('most_boundaries', 'BOUNDARY TOP', 'WHO BATTER SCORE'),
  q('most_sixes', 'SIX TOP', 'WHO BATTER SCORE'),
  q('most_fours', 'FOUR TOP', 'WHO BATTER SCORE'),
  q('top_scorer', 'TOP RUNS|SCORE|SCORER|BATTER', 'WHO CURRENT RUNS SCORE SCORER BATTER'),
  q('on_strike', 'ONSTRIKE', 'WHO BATTER CURRENT'),
  q('current_bowler', 'BOWLER|HOLDING WHO|CURRENT', 'WHO CURRENT BOWLER HOLDING'),
  q('current_batters', 'BATTER|CREASE WHO|CURRENT', 'WHO CURRENT BATTER CREASE'),
  q('extras', 'EXTRAS|WIDE|NOBALL', 'RUNS CURRENT BALL EXTRAS WIDE NOBALL CONCEDED'),
  q('sixes', 'SIX', 'CURRENT RUNS SCORE'),
  q('fours', 'FOUR', 'CURRENT RUNS SCORE'),
  q('boundaries', 'BOUNDARY', 'CURRENT RUNS SCORE'),
  q('wickets', 'WICKET|OUT|FALL', 'CURRENT WHO FALL OUT BATTER WICKET'),
  q('result', 'RESULT|WIN', 'WHO SCORE CURRENT'),
  q('player', '', 'RUNS SCORE WICKET BALL BATTER BOWLER SIX FOUR BOUNDARY OVER OUT RUNOUT CURRENT FALL', { players: [1, 1] }),
  q('score', 'SCORE|RUNS', 'CURRENT SCORE RUNS'),
];

/** Whether this query accounts for everything in the parsed question. */
export function accounts(intent, parsed, concepts = parsed.concepts) {
  const { players, overNo, afterOvers, lastOvers } = parsed;
  if ((lastOvers != null) !== intent.lastN) return false;
  const [min, max] = intent.players;
  if (players.length < min || players.length > max) return false;
  if (overNo != null && !intent.over) return false;
  if (intent.over === 'required' && overNo == null) return false;
  if ((afterOvers != null) !== intent.after) return false;
  const needed = new Set(intent.need.flat());
  return intent.need.every((group) => group.some((c) => concepts.has(c)))
    && [...concepts].every((c) => needed.has(c) || intent.allow.has(c))
    && (!intent.when || intent.when({ ...parsed, concepts }));
}
