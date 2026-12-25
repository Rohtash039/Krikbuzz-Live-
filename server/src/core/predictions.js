import { BUCKETS, bucketFor, adjacentBuckets } from '../../../shared/buckets.js';
import { MAX_OVERS, openOver } from '../../../shared/scorecard.js';
import { query, transaction } from '../db/pool.js';
import { HttpError } from '../http.js';
import { lockBoards, refresh, PICKED } from './totals.js';

export { openOver };

/**
 * Works every prediction of a match out again from its scorecard: after a correction, or
 * anything else that is not a delivery. An over that is no longer complete goes back to pending.
 */
export async function resettle(client, matchId, run, state) {
  await lockBoards(client);
  const { rows } = await client.query(
    'SELECT DISTINCT innings, over FROM predictions WHERE match_id = $1 AND run = $2', [matchId, run]);
  let changed = 0;
  for (const { innings, over } of rows) {
    const inn = state?.innings[innings - 1];
    const bowled = inn?.overRunsList.find((o) => o.over === over);
    const status = bowled ? 'scored' : state?.complete || inn?.complete ? 'void' : 'pending';
    const bucket = bowled ? bucketFor(bowled.runs) : null;
    const { rowCount } = await client.query(
      `UPDATE predictions SET status = $5, actual = $6,
              scored_at = CASE WHEN $5 = 'scored' THEN COALESCE(scored_at, now()) ELSE scored_at END,
              points = CASE WHEN bucket = $7 THEN 10 WHEN bucket = ANY($8) THEN 3 ELSE 0 END
        WHERE match_id = $1 AND run = $2 AND innings = $3 AND over = $4`,
      [matchId, run, innings, over, status, bowled?.runs ?? null, bucket, bucket ? adjacentBuckets(bucket) : []]);
    changed += rowCount;
  }
  if (changed) {
    const { rows: picks } = await client.query(
      `SELECT DISTINCT ${PICKED} FROM predictions WHERE match_id = $1 AND run = $2 AND scored_at IS NOT NULL`,
      [matchId, run]);
    await refresh(client, picks.map((pick) => ({ ...pick, matchId, run })));
  }
  return changed > 0;
}

/**
 * Settles predictions touched by a ball. Runs inside the ball writer's transaction.
 * `state` already includes the ball.
 */
export async function settle(client, matchId, ball, state) {
  const inn = state.innings[ball.innings - 1];
  const overDone = (ball.legal && inn.legalBalls % 6 === 0) || inn.complete;
  if (!overDone) return false;

  await lockBoards(client);
  const runs = inn.overRuns;
  const exact = bucketFor(runs);
  const key = [matchId, ball.run, ball.innings];
  const scored = await client.query(
    `UPDATE predictions SET status = 'scored', actual = $5, scored_at = now(),
            points = CASE WHEN bucket = $6 THEN 10 WHEN bucket = ANY($7) THEN 3 ELSE 0 END
      WHERE match_id = $1 AND run = $2 AND innings = $3 AND over = $4 AND status = 'pending'
      RETURNING ${PICKED}`,
    [...key, ball.over, runs, exact, adjacentBuckets(exact)],
  );
  await refresh(client, scored.rows.map((pick) => ({ ...pick, matchId, run: ball.run })));
  // Overs that will now never be bowled.
  if (inn.complete) {
    await client.query(
      `UPDATE predictions SET status = 'void'
        WHERE match_id = $1 AND run = $2 AND innings = $3 AND over > $4 AND status = 'pending'`,
      [...key, ball.over],
    );
  }
  return scored.rowCount > 0;
}

export async function predict(userId, matchId, body = {}) {
  const { bucket } = body;
  const innings = Number(body.innings);
  const over = Number(body.over);
  if (!BUCKETS.includes(bucket)) throw new HttpError(400, `bucket must be one of ${BUCKETS.join(', ')}`);
  if (!Number.isInteger(innings) || innings < 1) throw new HttpError(400, 'innings must be 1 or 2');
  if (!Number.isInteger(over) || over < 1) throw new HttpError(400, `over must be between 1 and ${MAX_OVERS}`);

  return transaction(async (client) => {
    // FOR SHARE blocks the ball writer until we commit, so an over cannot start mid-insert.
    const { rows: [match] } = await client.query(
      `SELECT run, cur_innings, cur_over, complete, repeats, status, max_overs, super_overs
         FROM matches WHERE id = $1 FOR SHARE`, [matchId],
    );
    if (!match) throw new HttpError(404, 'Match not found');
    // Innings 3 and up are super overs, open only once a tie has called for them.
    if (innings > 2 + 2 * match.super_overs) throw new HttpError(400, 'innings must be 1 or 2');
    const overs = innings > 2 ? 1 : match.max_overs;
    if (over > overs) throw new HttpError(400, `over must be between 1 and ${overs}`);
    if (!match.repeats && ['completed', 'abandoned'].includes(match.status)) throw new HttpError(409, 'This match is over');

    const started = match.complete || innings < match.cur_innings ||
      (innings === match.cur_innings && over <= match.cur_over);
    // Without a run, honour the advertised open over, which may belong to the next match.
    // The last over of a match is under way, so "innings 1, over 1" means the next one.
    const lastOver = match.cur_innings > 2 || (match.cur_innings === 2 && match.cur_over >= match.max_overs);
    const rollsOver = match.repeats && (match.complete || (lastOver && innings === 1 && over === 1));
    const run = body.run == null ? match.run + (rollsOver ? 1 : 0) : Number(body.run);
    if (run !== match.run && !(match.repeats && run === match.run + 1)) {
      throw new HttpError(409, 'Predictions for that match are closed');
    }
    if (run === match.run && started) throw new HttpError(409, 'Predictions for that over are locked');

    const { rows } = await client.query(
      `INSERT INTO predictions (user_id, match_id, run, innings, over, bucket)
       VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING
       RETURNING id, run, innings, over, bucket, status, points`,
      [userId, matchId, run, innings, over, bucket],
    );
    if (!rows.length) throw new HttpError(409, 'You already predicted that over');
    return rows[0];
  });
}

export async function myPredictions(userId, matchId) {
  const { rows } = await query(
    `SELECT run, innings, over, bucket, status, points, actual FROM predictions
      WHERE user_id = $1 AND match_id = $2 ORDER BY id DESC LIMIT 30`,
    [userId, matchId],
  );
  return rows;
}
