import { BUCKETS, bucketFor, adjacentBuckets } from '../../../shared/buckets.js';
import { MAX_OVERS } from '../../../shared/scorecard.js';
import { query, transaction } from '../db/pool.js';
import { HttpError } from '../http.js';

/**
 * Settles predictions touched by a ball. Runs inside the ball writer's transaction.
 * `state` already includes the ball.
 */
export async function settle(client, matchId, ball, state) {
  const inn = state.innings[ball.innings - 1];
  const overDone = (ball.legal && inn.legalBalls % 6 === 0) || inn.complete;
  if (!overDone) return false;

  const runs = inn.overRuns;
  const exact = bucketFor(runs);
  const key = [matchId, ball.run, ball.innings];
  const scored = await client.query(
    `UPDATE predictions SET status = 'scored', actual = $5,
            points = CASE WHEN bucket = $6 THEN 10 WHEN bucket = ANY($7) THEN 3 ELSE 0 END
      WHERE match_id = $1 AND run = $2 AND innings = $3 AND over = $4 AND status = 'pending'`,
    [...key, ball.over, runs, exact, adjacentBuckets(exact)],
  );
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

/**
 * The next over that has not started: the one the UI offers first. Only a repeating channel has
 * a next match; otherwise null once there is nothing left to predict.
 */
export function openOver(state, repeats = true) {
  if (!state) return { run: 1, innings: 1, over: 1 };
  const nextMatch = repeats ? { run: state.run + 1, innings: 1, over: 1 } : null;
  if (state.complete) return nextMatch;
  const inn = state.innings.at(-1);
  if (!inn.complete && inn.overNumber < MAX_OVERS) {
    return { run: state.run, innings: inn.innings, over: inn.overNumber + 1 };
  }
  return inn.innings === 1 ? { run: state.run, innings: 2, over: 1 } : nextMatch;
}

export async function predict(userId, matchId, body = {}) {
  const { bucket } = body;
  const innings = Number(body.innings);
  const over = Number(body.over);
  if (!BUCKETS.includes(bucket)) throw new HttpError(400, `bucket must be one of ${BUCKETS.join(', ')}`);
  if (![1, 2].includes(innings)) throw new HttpError(400, 'innings must be 1 or 2');
  if (!Number.isInteger(over) || over < 1 || over > MAX_OVERS) {
    throw new HttpError(400, `over must be between 1 and ${MAX_OVERS}`);
  }

  return transaction(async (client) => {
    // FOR SHARE blocks the ball writer until we commit, so an over cannot start mid-insert.
    const { rows: [match] } = await client.query(
      'SELECT run, cur_innings, cur_over, complete, repeats, status FROM matches WHERE id = $1 FOR SHARE', [matchId],
    );
    if (!match) throw new HttpError(404, 'Match not found');
    if (!match.repeats && ['completed', 'abandoned'].includes(match.status)) throw new HttpError(409, 'This match is over');

    const started = match.complete || innings < match.cur_innings ||
      (innings === match.cur_innings && over <= match.cur_over);
    // Without a run, honour the advertised open over, which may belong to the next match.
    const rollsOver = match.repeats && (match.complete ||
      (match.cur_innings === 2 && match.cur_over >= MAX_OVERS && innings === 1 && over === 1));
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

export async function leaderboard(matchId) {
  const { rows } = await query(
    `SELECT u.id AS "userId", u.name,
            SUM(p.points)::int AS points,
            COUNT(*) FILTER (WHERE p.points = 10)::int AS exact,
            COUNT(*)::int AS predictions
       FROM predictions p JOIN users u ON u.id = p.user_id
      WHERE p.match_id = $1 AND p.status = 'scored'
      GROUP BY u.id, u.name
      ORDER BY points DESC, exact DESC, u.id
      LIMIT 50`,
    [matchId],
  );
  return rows.map((row, i) => ({ rank: i + 1, ...row }));
}

export async function myPredictions(userId, matchId) {
  const { rows } = await query(
    `SELECT run, innings, over, bucket, status, points, actual FROM predictions
      WHERE user_id = $1 AND match_id = $2 ORDER BY id DESC LIMIT 30`,
    [userId, matchId],
  );
  return rows;
}
