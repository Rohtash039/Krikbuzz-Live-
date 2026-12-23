// Ball-by-ball commentary, grouped into overs, newest first.
import { memo, useState } from 'react';
import { Radio, Sparkles, Trophy } from 'lucide-react';
import { ballLabel, inningsName } from '../../../shared/scorecard.js';
import { team } from '../lib/teams.js';
import { overByOver } from '../lib/cricket.js';
import { Chip, Crest, Empty, chipTone } from './ui.jsx';

const FILTERS = [
  { id: 'all', name: 'All balls', match: () => true },
  { id: 'wickets', name: 'Wickets', match: (b) => Boolean(b.wicket) },
  { id: 'boundaries', name: 'Boundaries', match: (b) => b.runs >= 4 },
];

const Ball = memo(function Ball({ ball, fresh }) {
  const label = ballLabel(ball);
  const tone = chipTone(label);
  return (
    <li className={`ball ball-${tone}${fresh ? ' fresh' : ''}`}>
      <span className="ball-over">{ball.over - 1}.{ball.ball}</span>
      <Chip label={label} />
      <div className="ball-text">
        {ball.wicket && <strong className="ball-flag">Wicket</strong>}
        {!ball.wicket && ball.runs >= 4 && <strong className="ball-flag">{ball.runs === 6 ? 'Six' : 'Four'}</strong>}
        <p>{ball.commentary}</p>
        <small>
          {ball.bowler} to {ball.striker}
          {ball.commentarySource?.startsWith('ai') && <span className="ai"><Sparkles size={11} aria-hidden="true" /> AI</span>}
        </small>
      </div>
    </li>
  );
});

function Summary({ summary }) {
  return (
    <article className="summary" style={{ '--team': team(summary.team).color }}>
      <header>
        <Crest name={summary.team} size={34} />
        <div>
          <h3>{inningsName(summary.innings)} summary</h3>
          <p>{summary.headline}</p>
        </div>
        {summary.source === 'ai' && <span className="ai"><Sparkles size={11} aria-hidden="true" /> AI</span>}
      </header>
      <ol>{summary.highlights.map((h) => <li key={h}>{h}</li>)}</ol>
    </article>
  );
}

export function Feed({ state, balls, summaries, liveFrom }) {
  const [filter, setFilter] = useState('all');
  if (!state?.innings.length) {
    return <Empty Icon={Radio} title="No balls yet">The next one is moments away.</Empty>;
  }
  const keep = FILTERS.find((f) => f.id === filter).match;
  const mine = balls.filter((b) => b.run === state.run);
  const newest = mine.at(-1)?.seq;

  const sections = state.innings.map((inn) => {
    const byOver = new Map();
    for (const ball of mine) {
      if (ball.innings !== inn.innings || !keep(ball)) continue;
      if (!byOver.has(ball.over)) byOver.set(ball.over, []);
      byOver.get(ball.over).unshift(ball);
    }
    const overs = overByOver(inn).filter((o) => byOver.has(o.over)).reverse();
    return { inn, overs, byOver, summary: summaries.find((s) => s.run === state.run && s.innings === inn.innings) };
  }).reverse();

  const nothing = sections.every((s) => !s.overs.length);

  return (
    <div className="feed">
      <div className="segmented" role="group" aria-label="Filter the commentary">
        {FILTERS.map((f) => (
          <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.name}</button>
        ))}
      </div>

      {state.result && <p className="result-card"><Trophy size={20} aria-hidden="true" /> {state.result}</p>}
      {nothing && <Empty Icon={Radio} title={`No ${filter} yet`}>They will appear here as they happen.</Empty>}

      {sections.map(({ inn, overs, byOver, summary }) => (
        <section key={inn.innings} aria-label={`${inn.battingTeam}, ${inningsName(inn.innings)}`}>
          {summary && <Summary summary={summary} />}
          {overs.map((over) => (
            <div className="overblock" key={over.over}>
              <header style={{ '--team': team(inn.battingTeam).color }}>
                <strong>Over {over.over}</strong>
                <span>{over.runs} run{over.runs === 1 ? '' : 's'}{over.wickets.length ? ` · ${over.wickets.length} wkt` : ''}{over.live ? ' · in play' : ''}</span>
                <span className="total">{team(inn.battingTeam).code} {over.total}/{over.down}</span>
              </header>
              <ol>
                {byOver.get(over.over).map((ball) => <Ball key={ball.seq} ball={ball} fresh={ball.seq === newest && ball.seq > liveFrom} />)}
              </ol>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
