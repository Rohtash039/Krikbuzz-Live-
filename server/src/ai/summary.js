// Innings summary: code picks the three highlights, the LLM may only reword them. The template
// version is saved at once; the AI version is made only when somebody is there to read it, by a
// job, and then kept for good.
import { config } from '../config.js';
import { query } from '../db/pool.js';
import { publish } from '../realtime/bus.js';
import { complete, parseJson, llmEnabled, unavailable } from './llm.js';
import { meter } from './budget.js';
import { summaryProblem } from './validator.js';
import { log, report } from '../log.js';


export function highlightsOf(inn) {
  const bat = Object.values(inn.batters).sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
  const bowl = Object.values(inn.bowlers).sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  const big = [...inn.overRunsList].sort((a, b) => b.runs - a.runs)[0];
  return {
    headline: `${inn.battingTeam} finished ${inn.runs}/${inn.wickets} in ${inn.overs} overs.`,
    highlights: [
      `${bat.name} top-scored with ${bat.runs} off ${bat.balls} balls.`,
      `${bowl.name} was the pick of the bowlers with ${bowl.wickets} for ${bowl.runs}.`,
      `The biggest over was over ${big.over}, bowled by ${big.bowler}, which cost ${big.runs} runs.`,
    ],
    names: [bat.name, bowl.name, big.bowler],
  };
}

/** What clients see: none of the bookkeeping. */
const publicView = ({ run, innings, team, headline, highlights, source }) =>
  ({ run, innings, team, headline, highlights, source });

export async function summarise(matchId, run, inn, { watched }) {
  const data = { run, innings: inn.innings, team: inn.battingTeam, ...highlightsOf(inn), source: 'template' };
  await query(
    `INSERT INTO summaries (match_id, run, innings, data) VALUES ($1, $2, $3, $4)
     ON CONFLICT (match_id, run, innings) DO NOTHING`,
    [matchId, run, inn.innings, data],
  );
  await publish({ type: 'summary', matchId, summary: publicView(data) });
  if (watched) await queueRewording(matchId, run, inn.innings);
}

/** Asks for the AI version, unless that has been asked already. */
async function queueRewording(matchId, run, innings) {
  if (!llmEnabled()) return;
  await query(
    `INSERT INTO jobs (kind, payload) SELECT 'summary', $1::jsonb
      WHERE NOT EXISTS (SELECT 1 FROM jobs WHERE kind = 'summary' AND payload = $1::jsonb)`,
    [JSON.stringify({ matchId, run, innings })]);
}

/** The job: one call, each line checked against the facts it rewords. */
export async function reword({ matchId, run, innings }) {
  const key = [matchId, run, innings];
  const { rows: [row] } = await query(
    `SELECT data FROM summaries WHERE match_id = $1 AND run = $2 AND innings = $3
        AND data->>'source' = 'template' AND data->>'ai' IS DISTINCT FROM 'rejected'`, key);
  if (!row) return undefined; // done already, or corrected away
  const { data } = row;
  const save = (changes) => query(
    'UPDATE summaries SET data = data || $4::jsonb WHERE match_id = $1 AND run = $2 AND innings = $3',
    [...key, JSON.stringify(changes)]);

  const budget = meter('summary', config.caps.summary);
  let cause;
  const reply = await complete('commentary', {
    system: 'Rewrite each cricket highlight as one lively sentence. Keep every name and number exactly; add no new '
      + 'facts, shots, places or reactions. Reply with only a JSON array of 3 strings, same order.',
    user: JSON.stringify(data.highlights),
    maxTokens: 800,
    timeoutMs: 15_000,
    meter: budget,
    trace: (t) => { cause = t.cause; },
  });
  // No answer: try again later. A bad answer: keep the template for good.
  if (reply === null) {
    if (unavailable(cause)) return { later: 10 * 60_000 };
    throw new Error(`no reply (${cause})`);
  }
  const lines = parseJson(reply);
  const problem = !Array.isArray(lines) || lines.length !== data.highlights.length ? 'wrong shape'
    : lines.map((line, i) => summaryProblem(line, data.highlights[i], data.names)).find(Boolean);
  if (problem) {
    log.warn('summary rejected', { problem });
    await budget.reject();
    return save({ ai: 'rejected' });
  }
  const better = { highlights: lines.map((line) => line.trim()), source: 'ai' };
  await save({ ...better, ai: 'done' });
  await publish({ type: 'summary', matchId, summary: publicView({ ...data, ...better }) });
  return undefined;
}

/** Latest summaries. Opening them is what asks for the AI version of the current match's. */
export async function summaries(matchId, currentRun, { only = false } = {}) {
  const { rows } = await query(
    `SELECT data FROM summaries WHERE match_id = $1 AND ($2::int IS NULL OR run = $2)
      ORDER BY run DESC, innings DESC LIMIT 4`, [matchId, only ? currentRun : null],
  );
  for (const { data } of rows) {
    if (data.run === currentRun && data.source === 'template') {
      if (data.ai !== 'rejected') {
        queueRewording(matchId, data.run, data.innings).catch(report('summary'));
      }
    }
  }
  return rows.map((r) => publicView(r.data));
}
