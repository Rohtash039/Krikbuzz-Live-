// What clients are shown of a live match. The scorecard is serialised once per change, and
// compressed once, however many fans ask for it over HTTP or need it as a snapshot on their socket.
// Compressing its 100 KB for each of them was most of a small server's time.
import zlib from 'node:zlib';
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

const PACK = {
  br: (text) => zlib.brotliCompressSync(text, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } }),
  gzip: (text) => zlib.gzipSync(text),
};

function current(match) {
  const version = `${match.lastSeq}.${match.version}`;
  let hit = built.get(match);
  if (hit?.version === version) return hit;
  hit = {
    version,
    packed: {},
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
  return hit;
}

/** The body of GET /scorecard, as JSON text. */
export const scorecardJson = (match) => current(match).json;

/** The same, compressed with 'br' or 'gzip'. */
export function scorecardPacked(match, encoding) {
  const hit = current(match);
  hit.packed[encoding] ??= PACK[encoding](hit.json);
  return hit.packed[encoding];
}
