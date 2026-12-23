// A points table worked out from results every time, never kept as running totals, so a
// corrected match cannot leave it wrong.

/** Balls a side's innings counts for in net run rate: the full quota if it was bowled out. */
const ballsFaced = (inn) => (inn.wickets >= inn.maxWickets ? inn.maxOvers * 6 : inn.legalBalls);

/** `matches`: { status, winner, teams: [a, b], scorecard }. Super overs do not count for run rate. */
export function standings(matches) {
  const table = new Map();
  const row = (team) => {
    if (!table.has(team)) {
      table.set(team, { team, played: 0, won: 0, lost: 0, tied: 0, noResult: 0, points: 0, for: 0, faced: 0, against: 0, bowled: 0 });
    }
    return table.get(team);
  };
  for (const { status, winner, teams, scorecard } of matches) {
    for (const team of teams) {
      const r = row(team);
      r.played++;
      if (status === 'abandoned') { r.noResult++; r.points += 1; }
      else if (!winner) { r.tied++; r.points += 1; }
      else if (winner === team) { r.won++; r.points += 2; }
      else r.lost++;
    }
    if (status === 'abandoned') continue;
    for (const inn of scorecard?.innings.slice(0, 2) ?? []) {
      const batting = row(inn.battingTeam);
      const bowling = row(teams.find((t) => t !== inn.battingTeam));
      batting.for += inn.runs;
      batting.faced += ballsFaced(inn);
      bowling.against += inn.runs;
      bowling.bowled += ballsFaced(inn);
    }
  }
  const rate = (runs, balls) => (balls ? (runs * 6) / balls : 0);
  return [...table.values()]
    .map(({ for: scored, faced, against, bowled, ...r }) => ({
      ...r, netRunRate: Math.round((rate(scored, faced) - rate(against, bowled)) * 1000) / 1000,
    }))
    .sort((a, b) => b.points - a.points || b.netRunRate - a.netRunRate || a.team.localeCompare(b.team));
}
