// What clients are shown of a live match. The scorecard is serialised once per change, however
// many fans ask for it over HTTP or need it as a snapshot on their socket.
import { buildState, openOver, outcomeOf } from '../../../shared/scorecard.js';
import { replay } from '../../../shared/corrections.js';
import { runBalls } from './store.js';

export function describe(match) {
  const { state } = match;
  return {
    id: match.id,
    name: match.name,
    status: match.repeats ? (state ? 'live' : 'upcoming') : match.status,
    lastSeq: match.lastSeq,
    teams: state?.innings[0] ? [state.innings[0].battingTeam, state.innings[0].bowlingTeam] : match.teams ?? [],
    score: state?.innings.map((i) => ({ team: i.battingTeam, runs: i.runs, wickets: i.wickets, overs: i.overs, runRate: i.runRate })) ?? [],
    result: state?.result ?? null,
    outcome: outcomeOf(state),
    openPrediction: openOver(state, match.repeats),
    repeats: match.repeats,
    source: match.source,
    venue: match.venue,
  };
}

const built = new WeakMap();

/** The body of GET /scorecard, as JSON text. */
export function scorecardJson(match) {
  const version = `${match.lastSeq}.${match.version}`;
  let hit = built.get(match);
  if (hit?.version === version) return hit.json;
  hit = {
    version,
    json: JSON.stringify({
      match: describe(match),
      lastSeq: match.lastSeq,
      state: match.state,
      // For the scorer console: who is playing, and what was entered between deliveries.
      ...(match.source !== 'simulator' && {
        squads: match.squads,
        entries: replay(match.events).events.filter((e) => e.type !== 'ball'),
      }),
      recentBalls: match.state ? runBalls(match) : [], // the current match, for feed and charts
      lastOutcome: match.state ? outcomeOf(buildState(runBalls(match, match.state.run - 1))) : null,
    }),
  };
  built.set(match, hit);
  return hit.json;
}
