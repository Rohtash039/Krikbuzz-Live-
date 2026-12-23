// In-memory copy of each active match's balls and live scorecard, so ticks, replays and reads
// never wait on the database. Every instance keeps its own, fed by the bus and by sync().
// Finished matches are loaded when somebody asks for them and dropped again afterwards.
import { applyBall } from '../../../shared/scorecard.js';
import { query } from '../db/pool.js';

export const RETAINED_RUNS = 5;
const IDLE_MS = 5 * 60_000;
// Also true for a little after a match ends, so a follower still learns of the last ball.
const ACTIVE = `(m.status IN ('scheduled', 'live', 'innings_break') OR m.completed_at > now() - interval '10 minutes')`;

const matches = new Map();
const loading = new Map();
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

export function getMatch(id) {
  const match = matches.get(id);
  if (match) match.touched = Date.now();
  return match;
}

export const listMatches = () => [...matches.values()];

function statusOf({ repeats, state, status }) {
  if (repeats) return 'live';
  if (!state) return status;
  if (state.complete) return state.abandoned ? 'abandoned' : 'completed';
  return state.innings.at(-1).complete ? 'innings_break' : 'live';
}

function append(match, ball, notify) {
  match.balls.push(ball);
  match.state = applyBall(match.state, ball);
  match.status = statusOf(match);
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

/** Squads of a one-off match: the XI chosen for it, or else the teams' own. */
async function squadsOf(id, teams) {
  let { rows } = await query(
    `SELECT t.name AS team, x.name FROM match_players x JOIN teams t ON t.id = x.team_id
      WHERE x.match_id = $1 ORDER BY x.position`, [id]);
  if (!rows.length) {
    ({ rows } = await query(
      `SELECT t.name AS team, p.name FROM players p JOIN teams t ON t.id = p.team_id
        WHERE t.name = ANY($1) ORDER BY p.position`, [teams]));
  }
  return Object.fromEntries(teams.map((team) => [team, rows.filter((r) => r.team === team).map((r) => r.name)]));
}

async function load(id) {
  const { rows: [row] } = await query(
    `SELECT m.name, m.source, m.repeats, m.status, m.max_overs AS "maxOvers", a.name AS "teamA", b.name AS "teamB"
       FROM matches m LEFT JOIN teams a ON a.id = m.team_a_id LEFT JOIN teams b ON b.id = m.team_b_id
      WHERE m.id = $1 AND m.channel_id IS NULL`, [id]);
  if (!row) return null;
  const { teamA, teamB, ...fields } = row;
  const teams = teamA && teamB ? [teamA, teamB] : null;
  const match = {
    id, ...fields, teams, squads: !row.repeats && teams ? await squadsOf(id, teams) : null,
    balls: [], state: null, lastSeq: 0, queue: Promise.resolve(), touched: Date.now(),
  };
  await catchUp(match);
  matches.set(id, match);
  return match;
}

/** The match, loading it if need be. Null if there is no such channel. */
export function ensureMatch(id) {
  if (matches.has(id)) return Promise.resolve(getMatch(id));
  if (!loading.has(id)) loading.set(id, load(id).finally(() => loading.delete(id)));
  return loading.get(id);
}

/**
 * Picks up new matches and balls written elsewhere, with or without Redis. One small query,
 * once a second on every instance.
 */
export async function sync() {
  const { rows } = await query(
    `SELECT m.id, m.status, m.last_seq AS "lastSeq" FROM matches m
      WHERE m.channel_id IS NULL AND ${ACTIVE} ORDER BY m.repeats DESC, m.id`);
  for (const row of rows) {
    const match = matches.get(row.id);
    if (!match) {
      await ensureMatch(row.id);
      continue;
    }
    match.touched = Date.now();
    if (row.lastSeq > match.lastSeq) await refresh(row.id);
    // Before the first ball only the row can say what has changed.
    else if (!match.lastSeq) match.status = match.repeats ? 'live' : row.status;
  }
  for (const [id, match] of matches) {
    if (!match.repeats && Date.now() - match.touched > IDLE_MS) matches.delete(id);
  }
}

/** Accepts a ball from the writer or the bus; duplicates are dropped and gaps are filled from the DB. */
export function ingest(matchId, ball) {
  const match = matches.get(matchId);
  if (!match) return Promise.resolve(); // sync() will load it, whole
  match.queue = match.queue.then(async () => {
    if (ball.seq <= match.lastSeq) return;
    if (ball.seq > match.lastSeq + 1) await catchUp(match, true);
    if (ball.seq > match.lastSeq) append(match, ball, true);
  }).catch((err) => console.error('ingest failed:', err.message));
  return match.queue;
}

export function refresh(matchId) {
  const match = matches.get(matchId);
  if (!match) return Promise.resolve();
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
