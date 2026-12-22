// Commentary for every ball without an LLM call for every ball. The LLM writes templates for
// each outcome once; code fills in the names. Live LLM lines are only for wickets. Every ball
// records where its line came from: ai_live, ai_template or builtin.
import { config } from '../config.js';
import { query } from '../db/pool.js';
import { complete, parseJson, llmEnabled } from './llm.js';
import { meter } from './budget.js';
import { templateProblem, unfill, vocabularyFor, slotsFor } from './validator.js';
import { OUTCOMES, DESCRIPTIONS, outcomeKey, targetFor, valuesOf, fill } from './outcomes.js';
import { BUILTIN } from './builtin.js';

const aiPool = new Map(); // outcome -> [{ id, text }]

const poolSize = (key) => aiPool.get(key)?.length ?? 0;
const addToPool = (key, id, text) => aiPool.set(key, [...(aiPool.get(key) ?? []), { id: `a:${id}`, text }]);

const builtinFor = (key) =>
  (BUILTIN[key] ?? BUILTIN[key.split(':')[0]]).map((text, i) => ({ id: `b:${key}:${i}`, text }));

/** (Re)loads stored templates, dropping any that no longer pass the current rules. */
export async function loadTemplates() {
  const { rows } = await query('SELECT id, outcome, text FROM commentary_templates ORDER BY id');
  aiPool.clear();
  for (const { id, outcome, text } of rows) {
    if (!templateProblem(text, outcome)) addToPool(outcome, id, text);
  }
}

/** Why a finished line may not be shown for this ball, or null. */
export const lineProblem = (line, ball) => templateProblem(unfill(line, valuesOf(ball)), outcomeKey(ball));

/**
 * A template for this outcome that none of the recent balls used: LLM ones first, then
 * built-ins. If all were used, the one used longest ago.
 */
export function choose(key, recent = []) {
  const ai = aiPool.get(key) ?? [];
  const unused = (pool) => pool.filter((t) => !recent.includes(t.id));
  let options = unused(ai);
  if (!options.length) options = unused(builtinFor(key));
  if (!options.length) {
    const pool = ai.length ? ai : builtinFor(key);
    return [...pool].sort((a, b) => recent.lastIndexOf(a.id) - recent.lastIndexOf(b.id))[0];
  }
  return options[Math.floor(Math.random() * options.length)];
}

/** Gives a new ball its line. `recent` holds the template ids of the previous 19 balls. */
export function decorate(ball, recent = []) {
  const key = outcomeKey(ball);
  let template = choose(key, recent);
  let line = fill(template.text, ball);
  if (lineProblem(line, ball)) {
    [template] = builtinFor(key);
    line = fill(template.text, ball);
  }
  ball.commentary = line;
  ball.commentarySource = template.id.startsWith('a:') ? 'ai_template' : 'builtin';
  ball.templateId = template.id;
  return ball;
}

const allowedWords = (key) => `Use only these words besides names and placeholders: ${[...vocabularyFor(key)].join(' ')}.
Do not describe the shot, where the ball went, the crowd, the weather, injuries, records or milestones.`;

const templatePrompt = (key, count, written) => `You write cricket commentary templates for one outcome: ${DESCRIPTIONS[key]}.
Write up to ${count} different lines, at most 20 words each, in the natural English a TV commentator speaks.
Put names in as the placeholders ${slotsFor(key).filter((s) => s !== 'runs').map((s) => `{${s}}`).join(', ')}. Never write digits.
Examples of the style (do not copy them): ${JSON.stringify(builtinFor(key).slice(0, 6).map((t) => t.text))}
${allowedWords(key)}
Number words that fit the outcome ("one", "single", "four") are welcome; only digits are not.
${/^(wide|noball)/.test(key)
  ? 'The run goes to the batting side, never to the batter: do not say {batter} gets, takes or adds it.\n' : ''}Every line must be a correct sentence. If you cannot write more natural lines with these words, write fewer.${written.length ? `
Already written, so make yours clearly different: ${JSON.stringify(written.slice(-25))}` : ''}
Reply with only a JSON array of strings.`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A second look by the model at lines that passed the rules, for what rules can't see: broken
 * English and claims a single ball doesn't support. Returns the rejected positions, or null
 * if it could not be done, in which case nothing is stored.
 */
async function proofread(key, lines, budget, backoffMs) {
  for (let attempt = 0; attempt < 3; attempt++) {
    let cause;
    const reply = await complete('commentary', {
      system: `You are a strict sub-editor of cricket commentary templates for one outcome: ${DESCRIPTIONS[key]}.
List the numbers, counting from 0, of the lines that are not natural, correct English, or that claim anything this one
ball does not show: who has the strike afterwards, what happened on other balls, how the shot was played.
Reply with only JSON: {"reject": [numbers]}`,
      user: JSON.stringify(lines),
      maxTokens: 1500,
      timeoutMs: 30_000,
      meter: budget,
      trace: (t) => { cause = t.cause; },
    });
    const rejected = parseJson(reply)?.reject;
    if (Array.isArray(rejected)) return new Set(rejected);
    if (cause === 'budget') return null;
    if (attempt < 2) await sleep(backoffMs);
  }
  return null;
}

/** The list in a reply; if it was cut off part-way, the items that arrived whole. */
export function parseList(reply) {
  const parsed = parseJson(reply);
  if (Array.isArray(parsed)) return parsed;
  const open = reply?.indexOf('[') ?? -1;
  if (open < 0) return null;
  const items = [...reply.slice(open).matchAll(/"(?:[^"\\]|\\.)*"(?=\s*[,\]])/g)].map((m) => JSON.parse(m[0]));
  return items.length ? items : null;
}

/**
 * Fills each outcome up to its target. Safe to stop and rerun: it asks only for what is
 * missing, within the daily cap. A rate limit means wait and try again, not give up.
 */
export async function generateTemplates({ pauseMs = 20_000, backoffMs = 65_000, log = console.log, onReply, outcomes = OUTCOMES } = {}) {
  const stats = { added: 0, duplicates: 0, calls: 0, rejected: [], stopped: 'every outcome is filled' };
  if (!llmEnabled()) return { ...stats, stopped: 'no LLM key' };
  const budget = meter('template', config.caps.template);
  const finish = (stopped) => {
    Object.assign(stats, stopped && { stopped });
    if (stats.added || stopped) log(`commentary templates: added ${stats.added}; ${stats.stopped}`);
    return stats;
  };

  for (const key of outcomes) {
    let barren = 0; // replies in a row that added nothing
    let failures = 0; // requests in a row with no reply
    while (poolSize(key) < targetFor(key) && barren < 2) {
      const count = Math.min(15, Math.ceil((targetFor(key) - poolSize(key)) * 1.3));
      let cause;
      const reply = await complete('commentary', {
        system: templatePrompt(key, count, (aiPool.get(key) ?? []).map((t) => t.text)),
        user: JSON.stringify({ outcome: key, count }),
        maxTokens: 2000, // the model's reasoning comes out of this too
        timeoutMs: 30_000,
        meter: budget,
        trace: (t) => { cause = t.cause; },
      });
      if (reply === null) {
        if (cause === 'budget') return finish("stopped at today's cap");
        if (++failures >= 4) return finish(`gave up after ${failures} requests with no reply (${cause})`);
        await sleep(backoffMs);
        continue;
      }
      failures = 0;
      stats.calls++;
      onReply?.(key, reply);
      const lines = parseList(reply);
      if (!lines) log(`commentary templates ${key}: the reply was not a JSON list`);
      let kept = 0;
      const problems = [];
      const refuse = async (text, problem) => {
        problems.push(problem);
        stats.rejected.push({ key, text, problem });
        await budget.reject();
      };
      const candidates = [];
      for (const raw of lines ?? []) {
        const text = typeof raw === 'string' ? raw.trim() : raw;
        const problem = templateProblem(text, key);
        if (problem) await refuse(text, problem);
        else if (builtinFor(key).some((t) => t.text === text)) stats.duplicates++; // copied an example
        else candidates.push(text);
      }
      const poor = candidates.length ? await proofread(key, candidates, budget, backoffMs) : new Set();
      if (!poor) return finish('stopped: could not proofread, so those lines were not stored');
      for (const [i, text] of candidates.entries()) {
        if (poor.has(i)) {
          await refuse(text, 'proofreader');
          continue;
        }
        const { rows: [row] } = await query(
          'INSERT INTO commentary_templates (outcome, text) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id',
          [key, text]);
        if (row) {
          addToPool(key, row.id, text);
          kept++;
        } else stats.duplicates++;
      }
      if (problems.length) {
        log(`commentary templates ${key}: kept ${kept}, rejected ${problems.length} (${[...new Set(problems)].slice(0, 5).join('; ')})`);
      }
      stats.added += kept;
      barren = kept ? 0 : barren + 1;
      await sleep(pauseMs);
    }
  }
  return finish();
}

/** One line written from this wicket's own facts, or null to keep the template line. */
async function writeWicketLine(ball) {
  const key = outcomeKey(ball);
  const budget = meter('wicket', config.caps.wicket);
  const { batter, bowler, fielder } = valuesOf(ball);
  const reply = await complete('commentary', {
    system: `You are a cricket commentator. Write one sentence, at most 20 words, about this wicket: ${DESCRIPTIONS[key] ?? key}.
Use the player names exactly as given and no others. No digits.
${allowedWords(key)}
Reply with only the sentence.`,
    user: JSON.stringify({ batter, ...(slotsFor(key).includes('bowler') && { bowler }), ...(fielder && { fielder }) }),
    maxTokens: 300,
    timeoutMs: 15_000,
    meter: budget,
  });
  if (reply === null) return null;
  const line = reply.trim().replace(/^["']+|["']+$/g, '');
  const problem = lineProblem(line, ball);
  if (problem) {
    console.warn(`wicket line rejected: ${problem}`);
    await budget.reject();
    return null;
  }
  return line;
}

/** Writes live lines for wickets in the background, only for an audience. The feed never waits. */
export function createWicketWriter({ isWatched, onLine }) {
  let queue = [];
  let busy = false;
  const timer = setInterval(async () => {
    if (busy || !queue.length) return;
    const ball = queue.shift();
    if (!isWatched() || Date.now() - ball.ts > 60_000) return;
    busy = true;
    try {
      const line = await writeWicketLine(ball);
      if (line) await onLine(ball, line);
    } catch (err) {
      console.error('wicket commentary:', err.message);
    } finally {
      busy = false;
    }
  }, 500);
  timer.unref();
  return {
    add(ball) {
      if (ball.wicket && llmEnabled() && isWatched()) queue = [...queue, ball].slice(-3);
    },
    stop: () => clearInterval(timer),
  };
}
