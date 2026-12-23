import { useEffect, useState } from 'react';
import { CalendarClock, History, Radio, RefreshCw, Trophy, WifiOff } from 'lucide-react';
import { api } from '../api.js';
import { Link } from '../lib/router.jsx';
import { Frame } from '../components/Frame.jsx';
import { Crest, Empty } from '../components/ui.jsx';

const REFRESH_MS = 10_000;
const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const STATUS = {
  live: 'Live', innings_break: 'Innings break', scheduled: 'Upcoming', upcoming: 'Upcoming',
  completed: 'Result', abandoned: 'Abandoned',
};

export function MatchCard({ match, note }) {
  const scoreOf = (name) => match.score.slice(0, 2).find((s) => s.team === name);
  const time = match.completedAt ?? match.startsAt;
  return (
    <Link to={`/matches/${match.id}`} className="matchcard">
      <span className="matchcard-top">
        <span className={`tag${match.status === 'live' ? ' tag-live' : ''}`}>{STATUS[match.status] ?? match.status}</span>
        <span>{note ?? [match.venue, time && when.format(new Date(time))].filter(Boolean).join(' · ')}</span>
      </span>
      {match.teams.map((name) => (
        <span className="matchcard-team" key={name}>
          <Crest name={name} size={28} />
          <span>{name}</span>
          {scoreOf(name) && <strong>{scoreOf(name).runs}/{scoreOf(name).wickets} <small>({scoreOf(name).overs})</small></strong>}
        </span>
      ))}
      {match.result && <span className="matchcard-result">{match.result}</span>}
    </Link>
  );
}

function Section({ title, Icon, empty, children }) {
  return (
    <section className="page-section" aria-label={title}>
      <h2><Icon size={18} aria-hidden="true" /> {title}</h2>
      {children.length ? <div className="cards">{children}</div> : <p className="hint card">{empty}</p>}
    </section>
  );
}

export function MatchesPage() {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const [older, setOlder] = useState({ matches: [], next: undefined });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    document.title = 'Matches · Krikbuzz Live';
    let closed = false;
    const load = () => document.visibilityState === 'visible' && api('/matches').then(
      (body) => !closed && (setData(body), setFailed(false)),
      () => !closed && setFailed(true));
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      closed = true;
      clearInterval(timer);
    };
  }, [attempt]);

  const cursor = older.next === undefined ? data?.nextBefore : older.next;
  const more = () => api(`/matches?before=${encodeURIComponent(cursor)}`)
    .then((body) => setOlder((o) => ({ matches: [...o.matches, ...body.matches], next: body.nextBefore })), () => setFailed(true));

  const list = data?.matches ?? [];
  const playing = list.filter((m) => ['live', 'innings_break', 'upcoming'].includes(m.status));
  const scheduled = list.filter((m) => m.status === 'scheduled');
  const results = [...list, ...older.matches].filter((m) => ['completed', 'abandoned'].includes(m.status));

  return (
    <Frame subtitle="All matches" className="page">
      <header className="page-head">
        <h1 className="page-title">Matches</h1>
        <Link to="/tournaments" className="btn btn-sm"><Trophy size={16} aria-hidden="true" /> Points table</Link>
      </header>
      {failed && !data && (
        <Empty Icon={WifiOff} title="We could not load the matches" action={(
          <button type="button" className="btn btn-primary" onClick={() => { setFailed(false); setAttempt((n) => n + 1); }}>
            <RefreshCw size={16} aria-hidden="true" /> Try again
          </button>
        )}>Check your connection.</Empty>
      )}
      {failed && data && <p className="error" role="alert">Could not refresh. This list may be out of date.</p>}
      {!data && !failed && (
        <div className="skeleton" role="status" aria-label="Loading matches">
          <div className="bone" /><div className="bone" /><div className="bone" />
        </div>
      )}
      {data && (
        <>
          <Section title="Live now" Icon={Radio} empty="Nothing is being played right now.">
            {playing.map((m) => <MatchCard key={m.id} match={m} />)}
          </Section>
          <Section title="Upcoming" Icon={CalendarClock} empty="Nothing is scheduled.">
            {[
              ...scheduled.map((m) => <MatchCard key={m.id} match={m} />),
              ...data.fixtures.map((f) => (
                <MatchCard key={`demo-${f.run}`} note={`Match ${f.run} of the demo`}
                  match={{ id: 'demo', status: 'scheduled', teams: f.teams, score: [] }} />
              )),
            ]}
          </Section>
          <Section title="Results" Icon={History} empty="No results yet.">
            {results.map((m) => <MatchCard key={m.id} match={m} />)}
          </Section>
          {cursor && <button type="button" className="btn wide" onClick={more}>Show older results</button>}
        </>
      )}
    </Frame>
  );
}
