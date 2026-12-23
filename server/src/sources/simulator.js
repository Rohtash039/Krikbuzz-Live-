// The ticking source: the next ball of a simulated match, from its current secret.
import crypto from 'node:crypto';
import { nextBall, runFor } from '../sim/simulator.js';

/** For the single writer: called inside its transaction, with the match row locked. */
export const simulated = (override) => async ({ match, row, client }) => {
  // A new run gets its own secret, created under the row lock. A new leader reads it back.
  const run = runFor(match.state);
  let secret = row.seed;
  if (!secret || row.seed_run !== run) {
    secret = crypto.randomBytes(32);
    await client.query('UPDATE matches SET seed = $2, seed_run = $3 WHERE id = $1', [match.id, secret, run]);
  }
  return { type: 'ball', ...nextBall(match.state, override, secret, match) };
};
