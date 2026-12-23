// The single write path for balls: the ticking loop and admin /simulate both use it.
import crypto from 'node:crypto';
import { applyBall } from '../../../shared/scorecard.js';
import { transaction } from '../db/pool.js';
import { settle } from '../core/predictions.js';
import { ensureMatch, ingest, refresh, RETAINED_RUNS } from '../core/store.js';
import { HttpError } from '../http.js';
import { publish } from '../realtime/bus.js';
import { decorate } from '../ai/commentary.js';
import { recordResult } from '../core/archive.js';
import { config } from '../config.js';
import { nextBall, runFor } from './simulator.js';

const chains = new Map();

/** Serialises writes per match; resolves with the committed ball. */
export function bowl(matchId, override) {
  const result = (chains.get(matchId) ?? Promise.resolve()).then(() => write(matchId, override).catch(async (err) => {
    // Another instance wrote since we last looked: catch up and try once more.
    if (!(err instanceof StaleStateError)) throw err;
    await refresh(matchId);
    return write(matchId, override);
  }));
  chains.set(matchId, result.catch(() => {}));
  return result;
}

async function write(matchId, override) {
  const match = await ensureMatch(matchId);
  await match.queue;

  const { ball, scored } = await transaction(async (client) => {
    const { rows: [row] } = await client.query(
      'SELECT id, repeats, source, status, last_seq, seed, seed_run FROM matches WHERE id = $1 FOR UPDATE', [matchId]);
    if (row.last_seq !== match.lastSeq) throw new StaleStateError();
    if (!row.repeats && ['completed', 'abandoned'].includes(row.status)) throw new HttpError(409, 'This match is over');

    // A new run gets its own secret, created under the row lock. A new leader reads it back.
    const run = runFor(match.state);
    let secret = row.seed;
    if (!secret || row.seed_run !== run) {
      secret = crypto.randomBytes(32);
      await client.query('UPDATE matches SET seed = $2, seed_run = $3 WHERE id = $1', [matchId, secret, run]);
    }

    const ball = {
      type: 'ball',
      matchId,
      seq: match.lastSeq + 1,
      ...nextBall(match.state, override, secret, match),
      ts: Date.now(),
    };
    decorate(ball, match.balls.slice(-19).map((b) => b.templateId));

    await client.query('INSERT INTO balls (match_id, seq, run, data) VALUES ($1, $2, $3, $4)',
      [matchId, ball.seq, ball.run, ball]);
    const state = applyBall(match.state ? structuredClone(match.state) : null, ball);
    await client.query(
      `UPDATE matches SET run = $2, cur_innings = $3, cur_over = $4, complete = $5, last_seq = $6, status = $7,
              super_overs = $8 WHERE id = $1`,
      [matchId, ball.run, ball.innings, ball.over, state.complete, ball.seq,
        row.repeats || !state.innings[ball.innings - 1].complete ? 'live' : 'innings_break', state.superOvers ?? 0],
    );
    const scored = await settle(client, matchId, ball, state);
    // With the last ball, so a match can never end without being recorded.
    if (state.complete) await recordResult(client, row, state, ball.ts);
    if (row.repeats && ball.ball === 1 && ball.over === 1 && ball.innings === 1) await discardOldBalls(client, matchId, ball.run);
    return { ball, scored };
  });

  // Committed: now it is safe for fans to see it.
  ball.ts = Date.now();
  await publish({ type: 'ball', matchId, ball });
  await ingest(matchId, ball);
  if (scored) await publish({ type: 'scored', matchId });
  return ball;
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
