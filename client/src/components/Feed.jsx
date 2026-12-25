// Ball-by-ball commentary, grouped into overs, newest first.
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Radio, Sparkles, Trophy } from 'lucide-react';
import { ballLabel } from '../../../shared/scorecard.js';
import { t, useLanguage } from '../i18n/index.js';
import { inningsName, resultText } from '../i18n/cricket.js';
import { team } from '../lib/teams.js';
import { overByOver } from '../lib/cricket.js';
import { Chip, Crest, Empty, chipTone } from './ui.jsx';

const FILTERS = [
  { id: 'all', match: () => true },
  { id: 'wickets', match: (b) => Boolean(b.wicket) },
  { id: 'boundaries', match: (b) => b.runs >= 4 },
];

const Ball = memo(function Ball(/** @type {{ ball: any, fresh: boolean }} */ { ball, fresh }) {
  useLanguage(); // memoised, so it must ask to be redrawn
  const label = ballLabel(ball);
  const tone = chipTone(label);
  return (
    <li className={`ball ball-${tone}${fresh ? ' fresh' : ''}`}>
      <span className="ball-over">{ball.over - 1}.{ball.ball}</span>
      <Chip label={label} />
      <div className="ball-text">
        {ball.wicket && <strong className="ball-flag">{t('feed.wicket')}</strong>}
        {!ball.wicket && ball.runs >= 4 && <strong className="ball-flag">{t(ball.runs === 6 ? 'feed.six' : 'feed.four')}</strong>}
        <p translate="no" lang="en">{ball.commentary}</p>
        <small>
          <span translate="no">{t('feed.to', { bowler: ball.bowler, striker: ball.striker })}</span>
          {ball.commentarySource?.startsWith('ai') && <span className="ai"><Sparkles size={11} aria-hidden="true" /> {t('common.ai')}</span>}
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
          <h3>{t('feed.summary', { innings: inningsName(summary.innings) })}</h3>
          <p translate="no" lang="en">{summary.headline}</p>
        </div>
        {summary.source === 'ai' && <span className="ai"><Sparkles size={11} aria-hidden="true" /> {t('common.ai')}</span>}
      </header>
      <ol translate="no" lang="en">{summary.highlights.map((h) => <li key={h}>{h}</li>)}</ol>
    </article>
  );
}

const FIRST_OVERS = 6;
const MORE_OVERS = 10;

/** The button for older overs, which presses itself when it is scrolled into view. */
function Older({ onMore }) {
  const ref = useRef(null);
  useEffect(() => {
    const seen = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) onMore(); }, { rootMargin: '400px' });
    seen.observe(ref.current);
    return () => seen.disconnect();
  }, [onMore]);
  return <button ref={ref} type="button" className="btn wide" onClick={onMore}>{t('feed.older')}</button>;
}

export function Feed({ state, balls, summaries, liveFrom }) {
  const [filter, setFilter] = useState('all');
  const [shown, setShown] = useState(FIRST_OVERS);
  // A new function after each step, so the observer looks again and can carry on.
  const showMore = useCallback(() => setShown((n) => n + MORE_OVERS), [shown]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!state?.innings.length) {
    return <Empty Icon={Radio} title={t('feed.empty')}>{t('feed.emptyNote')}</Empty>;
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
  const total = sections.reduce((n, s) => n + s.overs.length, 0);
  let room = shown;
  const visible = sections.map((section) => {
    const overs = section.overs.slice(0, room);
    room -= overs.length;
    return { ...section, overs };
  });

  return (
    <div className="feed">
      <div className="segmented" role="group" aria-label={t('feed.filter')}>
        {FILTERS.map((f) => (
          <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{t(`feed.${f.id}`)}</button>
        ))}
      </div>

      {state.result && <p className="result-card"><Trophy size={20} aria-hidden="true" /> {resultText(state)}</p>}
      {nothing && <Empty Icon={Radio} title={t(`feed.no${filter}`)}>{t('feed.willAppear')}</Empty>}

      {visible.map(({ inn, overs, byOver, summary }) => (
        <section key={inn.innings} aria-label={t('feed.inningsLabel', { team: inn.battingTeam, innings: inningsName(inn.innings) })}>
          {summary && <Summary summary={summary} />}
          {overs.map((over) => (
            <div className="overblock" key={over.over}>
              <header style={{ '--team': team(inn.battingTeam).color }}>
                <strong>{t('common.overNumber', { over: over.over })}</strong>
                <span>{t('common.runs', { count: over.runs })}{over.wickets.length ? ` · ${t('feed.wkt', { count: over.wickets.length })}` : ''}{over.live ? ` · ${t('feed.inPlay')}` : ''}</span>
                <span className="total" translate="no">{team(inn.battingTeam).code} {over.total}/{over.down}</span>
              </header>
              <ol>
                {byOver.get(over.over).map((ball) => <Ball key={ball.seq} ball={ball} fresh={ball.seq === newest && ball.seq > liveFrom} />)}
              </ol>
            </div>
          ))}
        </section>
      ))}
      {total > shown && <Older onMore={showMore} />}
    </div>
  );
}
