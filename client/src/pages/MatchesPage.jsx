import { useEffect, useState } from 'react';
import { CalendarClock, History, Radio, RefreshCw, Trophy, WifiOff } from 'lucide-react';
import { api } from '../api.js';
import { Link } from '../lib/router.jsx';
import { Frame } from '../components/Frame.jsx';
import { Crest, Empty } from '../components/ui.jsx';
import { locale, t } from '../i18n/index.js';
import { outcomeText } from '../i18n/cricket.js';
import { pageTitle } from '../lib/title.js';

const REFRESH_MS = 10_000;
const when = (date) => new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(date));
const STATUS = {
  live: 'matches.live_', innings_break: 'matches.break', scheduled: 'matches.scheduled', upcoming: 'matches.scheduled',
  completed: 'matches.completed', abandoned: 'matches.abandoned',
};

export function MatchCard({ match, note = undefined }) {
  const scoreOf = (name) => match.score.slice(0, 2).find((s) => s.team === name);
  const time = match.completedAt ?? match.startsAt;
  return (
    <Link to={`/matches/${match.id}`} className="matchcard">
      <span className="matchcard-top">
        <span className={`tag${match.status === 'live' ? ' tag-live' : ''}`}>{t(STATUS[match.status] ?? 'matches.scheduled')}</span>
        <span translate={note ? undefined : 'no'}>{note ?? [match.venue, time && when(time)].filter(Boolean).join(' · ')}</span>
      </span>
      {match.teams.map((name) => (
        <span className="matchcard-team" key={name} translate="no">
          <Crest name={name} size={28} />
          <span>{name}</span>
          {scoreOf(name) && <strong>{scoreOf(name).runs}/{scoreOf(name).wickets} <small>({scoreOf(name).overs})</small></strong>}
        </span>
      ))}
      {match.result && <span className="matchcard-result">{outcomeText(match.outcome, match.result)}</span>}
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

const SAVED = 'match-list';
const lastList = () => {
  try { return JSON.parse(localStorage.getItem(SAVED)); } catch { return null; }
};

export function MatchesPage() {
  const [data, setData] = useState(() => lastList()?.data ?? null);
  const [loadedAt, setLoadedAt] = useState(() => lastList()?.at ?? null);
  const [failed, setFailed] = useState(false);
  const [older, setOlder] = useState({ matches: [], next: undefined });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    document.title = pageTitle(t('matches.title'));
    let closed = false;
    const load = () => document.visibilityState === 'visible' && api('/matches').then(
      (body) => {
        if (closed) return;
        setData(body);
        setLoadedAt(Date.now());
        setFailed(false);
        try { localStorage.setItem(SAVED, JSON.stringify({ data: body, at: Date.now() })); } catch { /* storage full or blocked */ }
      },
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
    <Frame subtitle={t('matches.all')} className="page">
      <header className="page-head">
        <h1 className="page-title">{t('matches.title')}</h1>
        <Link to="/tournaments" className="btn btn-sm"><Trophy size={16} aria-hidden="true" /> {t('matches.table')}</Link>
      </header>
      {failed && !data && (
        <Empty Icon={WifiOff} title={t('matches.failed')} action={(
          <button type="button" className="btn btn-primary" onClick={() => { setFailed(false); setAttempt((n) => n + 1); }}>
            <RefreshCw size={16} aria-hidden="true" /> {t('common.tryAgain')}
          </button>
        )}>{t('matches.check')}</Empty>
      )}
      {failed && data && (
        <p className="error" role="alert">
          {t('matches.stale')}
          {loadedAt && ` ${t('offline.updated', { time: new Intl.DateTimeFormat(locale(), { hour: 'numeric', minute: '2-digit' }).format(loadedAt) })}`}
        </p>
      )}
      {!data && !failed && (
        <div className="skeleton" role="status" aria-label={t('matches.loading')}>
          <div className="bone" /><div className="bone" /><div className="bone" />
        </div>
      )}
      {data && (
        <>
          <Section title={t('matches.live')} Icon={Radio} empty={t('matches.noLive')}>
            {playing.map((m) => <MatchCard key={m.id} match={m} />)}
          </Section>
          <Section title={t('matches.upcoming')} Icon={CalendarClock} empty={t('matches.noUpcoming')}>
            {[
              ...scheduled.map((m) => <MatchCard key={m.id} match={m} />),
              ...data.fixtures.map((f) => (
                <MatchCard key={`demo-${f.run}`} note={t('matches.demoNumber', { number: f.run })}
                  match={{ id: 'demo', status: 'scheduled', teams: f.teams, score: [] }} />
              )),
            ]}
          </Section>
          <Section title={t('matches.results')} Icon={History} empty={t('matches.noResults')}>
            {results.map((m) => <MatchCard key={m.id} match={m} />)}
          </Section>
          {cursor && <button type="button" className="btn wide" onClick={more}>{t('matches.older')}</button>}
        </>
      )}
    </Frame>
  );
}
