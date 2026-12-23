// In-memory copy of the retained balls and the live scorecard, so ticks, replays and
// reads never wait on the database. Every instance keeps its own, fed by the bus.
import { applyBall } from '../../../shared/scorecard.js';
import { query } from '../db/pool.js';

export const RETAINED_RUNS = 5;

const matches = new Map();
const listeners = [];

/** Called once for each newly seen ball, in seq order. */
export const onBall = (fn) => listeners.push(fn);

const serialised = new WeakMap();

/** A ball's JSON, built once however many sockets replay it. */
export function wire(ball) {
  let json = serialised.get(ball);
  if (!json) serialised.set(ball, (json = JSON.stringify(ball)));
  return json;
}

export const changed = (ball) => serialised.delete(ball);

export const getMatch = (id) => matches.get(id);
export const listMatches = () => [...matches.values()];

export async function loadMatches() {
  // Records of finished runs are not channels: nothing is written to them.
  const { rows } = await query('SELECT id, name FROM matches WHERE channel_id IS NULL');
  for (const { id, name } of rows) {
    const match = { id, name, balls: [], state: null, lastSeq: 0, queue: Promise.resolve() };
    matches.set(id, match);
    await catchUp(match);
  }
}

function append(match, ball, notify) {
  match.balls.push(ball);
  match.state = applyBall(match.state, ball);
  match.lastSeq = ball.seq;
  const oldest = ball.run - RETAINED_RUNS + 1;
  while (match.balls[0].run < oldest) match.balls.shift();
  if (notify) listeners.forEach((fn) => fn(match, ball));
}

async function catchUp(match, notify = false) {
  const { rows } = await query(
    `SELECT b.data FROM balls b JOIN matches m ON m.id = b.match_id
      WHERE b.match_id = $1 AND b.seq > $2 AND b.run > m.run - $3 ORDER BY b.seq`,
    [match.id, match.lastSeq, RETAINED_RUNS],
  );
  for (const { data } of rows) {
    if (data.seq > match.lastSeq) append(match, data, notify);
  }
}

/** Accepts a ball from the writer or the bus; duplicates are dropped and gaps are filled from the DB. */
export function ingest(matchId, ball) {
  const match = matches.get(matchId);
  if (!match) return Promise.resolve();
  match.queue = match.queue.then(async () => {
    if (ball.seq <= match.lastSeq) return;
    if (ball.seq > match.lastSeq + 1) await catchUp(match, true);
    if (ball.seq > match.lastSeq) append(match, ball, true);
  }).catch((err) => console.error('ingest failed:', err.message));
  return match.queue;
}

export function refresh(matchId) {
  const match = matches.get(matchId);
  match.queue = match.queue
    .then(() => catchUp(match, true))
    .catch((err) => console.error('refresh failed:', err.message));
  return match.queue;
}

export const ballsSince = (match, since) => {
  // seq is contiguous, so the start index is direct arithmetic.
  const first = match.balls[0]?.seq ?? 0;
  return match.balls.slice(Math.max(since - first + 1, 0));
};

export const runBalls = (match, run = match.state?.run) => match.balls.filter((b) => b.run === run);
