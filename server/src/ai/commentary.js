// Every ball gets a template line instantly. LLM lines are generated in batches, cached
// by a hash of the ball's facts, and never block the feed.
import crypto from 'node:crypto';
import { query } from '../db/pool.js';
import { newMatchState, applyBall } from '../../../shared/scorecard.js';
import { nextBall } from '../sim/simulator.js';
import { FIXTURES } from '../sim/players.js';
import { complete, parseJson, llmEnabled } from './llm.js';
import { isGrounded } from './grounding.js';

const BATCH = 10;
const cache = new Map();

export async function loadCache() {
  const { rows } = await query('SELECT hash, text FROM commentary');
  for (const { hash, text } of rows) cache.set(hash, text);
}

export async function remember(hash, text) {
  cache.set(hash, text);
  await query('INSERT INTO commentary (hash, text) VALUES ($1, $2) ON CONFLICT DO NOTHING', [hash, text]);
}

export const cached = (hash) => cache.get(hash);
export const hashOf = (value) => crypto.createHash('sha1').update(JSON.stringify(value)).digest('hex');

/** Only per-ball facts: no scores, so a line stays valid whenever this ball recurs. */
export const factsOf = (ball) => ({
  over: ball.over,
  ball: ball.ball,
  batter: ball.striker,
  bowler: ball.bowler,
  runsOffBat: ball.runs,
  extraRuns: ball.extras,
  extraType: ball.extraType,
  wicket: ball.wicket,
});

/** Picks a phrasing from the ball's position, so consecutive balls read differently. */
const pick = (ball, lines) => lines[((ball.over * 5 + ball.ball + ball.runs) || 0) % lines.length];

/** Varied wording, but only facts the ball records: no invented shots, lines or fielding. */
export function template(ball) {
  const { striker: bat, bowler, runs, extras, extraType, wicket } = ball;
  if (wicket) {
    const out = wicket.playerOut;
    return {
      bowled: `${bowler} bowls ${out}. A big breakthrough.`,
      lbw: `${out} is out lbw to ${bowler}.`,
      caught: `${out} is caught by ${wicket.fielder} off ${bowler}.`,
      stumped: `${out} is stumped by ${wicket.fielder} off ${bowler}.`,
      runout: `${out} is run out by ${wicket.fielder}.`,
    }[wicket.kind] ?? `${out} is out, ${bowler} bowling.`;
  }
  if (extraType === 'wide') {
    return pick(ball, [
      `${bowler} sends down a wide to ${bat}.`,
      `Wide from ${bowler}, and the batting side gets an extra.`,
    ]);
  }
  if (extraType === 'noball') return `No ball from ${bowler}, worth ${ball.total} to the batting side.`;
  if (extraType) {
    return `${extraType === 'bye' ? 'Byes' : 'Leg byes'}: ${extras} off ${bowler}'s delivery to ${bat}.`;
  }
  if (runs === 6) {
    return pick(ball, [
      `${bat} clears the rope off ${bowler}.`,
      `Maximum! ${bat} takes on ${bowler} and wins.`,
      `That has gone all the way. ${bat} takes ${bowler} for six.`,
    ]);
  }
  if (runs === 4) {
    return pick(ball, [
      `${bat} finds the boundary off ${bowler}.`,
      `To the rope! ${bat} gets four off ${bowler}.`,
      `Boundary for ${bat}, ${bowler} pays the price.`,
    ]);
  }
  if (runs === 0) {
    return pick(ball, [
      `Dot ball. ${bowler} keeps ${bat} quiet.`,
      `No run. ${bat} can't get ${bowler} away.`,
      `Nothing off that one from ${bowler} to ${bat}.`,
      `A dot ball from ${bowler}.`,
      `${bat} is held scoreless this ball.`,
      `${bowler} gives nothing away.`,
      `No addition to the score as ${bowler} holds firm.`,
    ]);
  }
  if (runs === 1) {
    return pick(ball, [
      `${bat} takes a single off ${bowler}.`,
      `One run to ${bat}.`,
      `Just the single for ${bat} this time.`,
      `${bat} picks up one off ${bowler}.`,
      `A single, and the score ticks along for ${bat}.`,
    ]);
  }
  return pick(ball, [
    `${bat} takes ${runs} runs off ${bowler}.`,
    `${runs} more to ${bat}.`,
    `${bat} comes back for ${runs} off ${bowler}.`,
  ]);
}

export function decorate(ball) {
  const hash = hashOf(factsOf(ball));
  const ai = cache.get(hash);
  ball.commentary = ai ?? template(ball);
  ball.commentarySource = ai ? 'ai' : 'template';
  return ball;
}

const DISMISSAL_WORDS = [
  ['caught', /\b(caught|catch(es)?)\b/],
  ['bowled', /\b(clean bowled|bowled him|castled)\b/],
  ['lbw', /\b(lbw|leg before)\b/],
  ['stumped', /\bstump(ed|ing)\b/],
  ['runout', /\brun[- ]out\b/],
];

export function validLine(text, ball) {
  if (typeof text !== 'string') return false;
  const line = text.trim();
  if (!line || line.length > 200 || line.includes('\n')) return false;
  const lower = line.toLowerCase();
  if (/\bsix(es)?\b|maximum/.test(lower) && ball.runs !== 6) return false;
  if (/\bfours?\b/.test(lower) && ball.runs !== 4) return false;
  if (/boundary/.test(lower) && ball.runs < 4) return false;
  if (!ball.wicket && /\b(wicket|dismiss\w*|lbw|stumped|caught|run out|is out|he's out|clean bowled|is gone)\b/.test(lower)) return false;
  if (ball.wicket && DISMISSAL_WORDS.some(([kind, words]) => kind !== ball.wicket.kind && words.test(lower))) return false;
  return isGrounded(line, {
    numbers: [ball.runs, ball.extras, ball.total],
    names: [ball.striker, ball.bowler, ball.wicket?.playerOut, ball.wicket?.fielder],
  });
}

const SYSTEM = `You are a lively cricket commentator. You receive a JSON array of deliveries.
Write exactly one sentence (max 25 words) for each, using only the facts in that item.
Never mention scores, totals, over numbers, statistics, shot direction figures, or any player not named in the item.
Reply with only a JSON array of strings, in the same order.`;

/** Generates lines for the given balls; returns the ones that passed validation. */
export async function generate(balls) {
  const reply = await complete('commentary', {
    system: SYSTEM,
    user: JSON.stringify(balls.map((b) => ({ ...factsOf(b), over: undefined, ball: undefined }))),
    maxTokens: 1500,
    timeoutMs: 20_000,
  });
  const lines = parseJson(reply);
  if (!Array.isArray(lines)) return null;
  const accepted = [];
  for (const [i, ball] of balls.entries()) {
    if (!validLine(lines[i], ball)) continue;
    const text = lines[i].trim();
    await remember(hashOf(factsOf(ball)), text);
    accepted.push({ ball, text });
  }
  return accepted;
}

/** Live path for cache misses (e.g. after an admin /simulate changes the script). */
export function createQueue({ isActive, onLine }) {
  let pending = [];
  let busy = false;
  const timer = setInterval(async () => {
    if (busy || !pending.length || !isActive()) return;
    if (pending.length < BATCH && Date.now() - pending[0].ts < 12_000) return;
    busy = true;
    try {
      const lines = await generate(pending.splice(0, BATCH));
      for (const { ball, text } of lines ?? []) await onLine(ball, text);
    } catch (err) {
      console.error('commentary:', err.message);
    } finally {
      busy = false;
    }
  }, 2000);
  timer.unref();
  return {
    add(ball) {
      if (ball.commentarySource === 'ai' || !llmEnabled()) return;
      // Stale balls are not worth quota: keep only the newest.
      pending = [...pending, ball].slice(-BATCH * 2);
    },
    stop: () => clearInterval(timer),
  };
}

/** Every ball of one full demo match for each fixture, as the simulator will play them. */
export function scriptedBalls() {
  const balls = [];
  for (let run = 1; run <= FIXTURES.length; run++) {
    let state = newMatchState(run);
    while (!state.complete) {
      const ball = nextBall(state, {}, Buffer.from('warm-up preview'));
      balls.push(ball);
      state = applyBall(state, ball);
    }
  }
  return balls;
}

/** Fills the cache for all scripted balls, slowly. Safe to stop and rerun. */
export async function warmUp({ pauseMs = 15_000, backoffMs = 65_000, log = console.log } = {}) {
  if (!llmEnabled()) return;
  const unique = new Map(scriptedBalls().map((b) => [hashOf(factsOf(b)), b]));
  const missing = () => [...unique].filter(([hash]) => !cache.has(hash)).map(([, ball]) => ball);
  const todo = missing();
  if (!todo.length) return;
  log(`commentary warm-up: ${todo.length} balls to generate`);
  // The pause keeps within tokens-per-minute. A failed batch is retried after a longer wait;
  // several failures in a row mean the day's quota is gone. Rejected lines keep their template.
  let failures = 0;
  for (let i = 0; i < todo.length && failures < 5;) {
    const lines = await generate(todo.slice(i, i + BATCH));
    if (lines) {
      failures = 0;
      i += BATCH;
    } else {
      failures += 1;
    }
    await new Promise((resolve) => setTimeout(resolve, lines ? pauseMs : backoffMs));
  }
  log(`commentary warm-up: ${missing().length} balls still on templates`);
}
