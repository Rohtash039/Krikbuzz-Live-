// The single write path for events: the ticking loop, admin /simulate, the scorer and the
// provider all come through here. Commit to Postgres first, broadcast second.
import { applyEvent } from '../../../shared/scorecard.js';
import { replay } from '../../../shared/corrections.js';
import { transaction, writePool } from '../db/pool.js';
import { settle, resettle } from '../core/predictions.js';
import { ensureMatch, ingest, refresh, RETAINED_RUNS } from '../core/store.js';
import { HttpError } from '../http.js';
import { publish } from '../realtime/bus.js';
import { decorate } from '../ai/commentary.js';
import { announce } from '../core/notify.js';
import { recordResult, forgetResult } from '../core/archive.js';
import { config } from '../config.js';
import { simulated } from '../sources/simulator.js';

const chains = new Map();
const OVER = ['completed', 'abandoned'];

/**
 * Serialises writes per match; resolves with the committed event. \`prepare\` gets the match as
 * it stands and returns the event. \`expectedSeq\` refuses an entry made against an older state.
 */
/** @param {{ expectedSeq?: number }} [options] */
export function record(matchId, prepare, options = {}) {
  const result = (chains.get(matchId) ?? Promise.resolve()).then(() => write(matchId, prepare, options).catch(async (err) => {
    // Another instance wrote since we last looked: catch up and try once more.
    if (!(err instanceof StaleStateError)) throw err;
    await refresh(matchId);
    return write(matchId, prepare, options);
  }));
  chains.set(matchId, result.catch(() => {}));
  return result;
}

export const bowl = (matchId, override) => record(matchId, simulated(override));

/** @param {string} matchId @param {any} prepare @param {{ expectedSeq?: number }} options */
async function write(matchId, prepare, { expectedSeq }) {
  const match = await ensureMatch(matchId);
  await match.queue;

  const { event, scored } = await transaction(async (client) => {
    const { rows: [row] } = await client.query(
      `SELECT id, repeats, source, status, run, last_seq, seed, seed_run, cur_innings, cur_over
         FROM matches WHERE id = $1 FOR UPDATE`, [matchId]);
    if (row.last_seq !== match.lastSeq) throw new StaleStateError();
    if (expectedSeq !== undefined && expectedSeq !== row.last_seq) {
      throw new HttpError(409, 'The match has moved on: check the latest ball and try again');
    }

    const event = {
      ...(await prepare({ match, row, client })),
      matchId,
      seq: row.last_seq + 1,
      ts: Date.now(),
    };
    const correction = event.type === 'correction';
    // A finished match only takes corrections.
    if (!row.repeats && OVER.includes(row.status) && !correction) throw new HttpError(409, 'This match is over');

    const spoken = correction ? event.replacement : event;
    if (spoken?.type === 'ball') decorate(spoken, match.events.slice(-19).map((e) => e.templateId));
    const run = event.run;
    await client.query('INSERT INTO balls (match_id, seq, run, data) VALUES ($1, $2, $3, $4)',
      [matchId, event.seq, run, event]);

    const state = correction
      ? replay([...match.events.filter((e) => e.run === run), event]).state
      : applyEvent(match.state ? structuredClone(match.state) : null, event);
    await saveRow(client, row, event, state);
    await announce(client, matchId, match.teams, event, match.state, state);

    // Summaries of the run are written again from the corrected scorecard, or not at all.
    if (correction) await client.query('DELETE FROM summaries WHERE match_id = $1 AND run = $2', [matchId, run]);

    let scored = false;
    if (event.type === 'ball') scored = await settle(client, matchId, event, state);
    else if (event.type !== 'over_start') scored = await resettle(client, matchId, run, state);

    // With the last event, so a match can never end without being recorded.
    if (state?.complete) await recordResult(client, row, state, event.ts);
    else if (!row.repeats && OVER.includes(row.status)) await forgetResult(client, matchId);

    if (row.repeats && event.type === 'ball' && event.ball === 1 && event.over === 1 && event.innings === 1) {
      await discardOldBalls(client, matchId, run);
    }
    return { event, scored };
  }, writePool);

  // Committed: now it is safe for fans to see it.
  event.ts = Date.now();
  await publish({ type: 'ball', matchId, ball: event });
  await ingest(matchId, event);
  if (scored) await publish({ type: 'scored', matchId });
  return event;
}

function statusOf(row, state) {
  if (row.repeats) return 'live';
  if (state?.complete) return state.abandoned ? 'abandoned' : 'completed';
  return state?.innings.at(-1)?.complete ? 'innings_break' : 'live';
}

/** Where the match now is. The prediction lock only ever moves forward, so undo reopens nothing. */
async function saveRow(client, row, event, state) {
  let innings = row.cur_innings;
  let over = row.cur_over;
  if (event.type === 'ball' || event.type === 'over_start') {
    const later = event.run !== row.run || event.innings > innings || (event.innings === innings && event.over > over);
    if (later) [innings, over] = [event.innings, event.over];
  }
  await client.query(
    `UPDATE matches SET run = $2, cur_innings = $3, cur_over = $4, complete = $5, last_seq = $6, status = $7,
            super_overs = $8, max_overs = COALESCE($9, max_overs) WHERE id = $1`,
    [row.id, event.run, innings, over, state?.complete ?? false, event.seq, statusOf(row, state),
      state?.superOvers ?? 0, state?.maxOvers ?? null]);
}

/**
 * Drops whole runs past their retention, never the ones still served to reconnecting clients.
 * Their results and scorecards stay.
 */
const discardOldBalls = (client, matchId, run) => client.query(
  `DELETE FROM balls WHERE match_id = $1 AND run <=
     (SELECT max(run) FROM balls WHERE match_id = $1 AND run <= $2 AND (data->>'ts')::bigint < $3)`,
  [matchId, run - RETAINED_RUNS, Date.now() - config.demoBallHours * 3_600_000]);

export class StaleStateError extends Error {
  constructor() {
    super('match state is stale');
  }
}
