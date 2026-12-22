// Innings summary: code picks the three highlights, the LLM may only reword them.
import { query } from '../db/pool.js';
import { publish } from '../realtime/bus.js';
import { complete, parseJson } from './llm.js';
import { isGrounded, numbersIn } from './grounding.js';
import { cached, remember, hashOf } from './commentary.js';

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

async function reword(highlights, names) {
  const hash = hashOf(['summary', highlights]);
  if (cached(hash)) return JSON.parse(cached(hash));
  const reply = await complete('commentary', {
    system: 'Rewrite each cricket highlight as one vivid sentence. Keep every name and number exactly; add no new facts. Reply with only a JSON array of 3 strings, same order.',
    user: JSON.stringify(highlights),
    maxTokens: 800,
    timeoutMs: 15_000,
  });
  const lines = parseJson(reply);
  const ok = Array.isArray(lines) && lines.length === 3 && lines.every((line, i) =>
    typeof line === 'string' && line.length <= 250 &&
    isGrounded(line, { numbers: numbersIn(highlights[i]), names }));
  if (!ok) return null;
  await remember(hash, JSON.stringify(lines));
  return lines;
}

export async function summarise(matchId, run, inn) {
  const { headline, highlights, names } = highlightsOf(inn);
  const save = async (lines, source) => {
    const summary = { run, innings: inn.innings, team: inn.battingTeam, headline, highlights: lines, source };
    await query(
      `INSERT INTO summaries (match_id, run, innings, data) VALUES ($1, $2, $3, $4)
       ON CONFLICT (match_id, run, innings) DO UPDATE SET data = EXCLUDED.data`,
      [matchId, run, inn.innings, summary],
    );
    await publish({ type: 'summary', matchId, summary });
  };
  await save(highlights, 'template');
  const better = await reword(highlights, names);
  if (better) await save(better, 'ai');
}

export async function summaries(matchId) {
  const { rows } = await query(
    'SELECT data FROM summaries WHERE match_id = $1 ORDER BY run DESC, innings DESC LIMIT 4', [matchId],
  );
  return rows.map((r) => r.data);
}
