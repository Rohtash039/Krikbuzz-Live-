import { useEffect, useRef, useState, lazy, Suspense } from 'react';
import {
  ChartColumn, ClipboardList, MessagesSquare, Radio, RefreshCw, Sparkles, Target, WifiOff,
} from 'lucide-react';
import { currentInnings } from '../../../shared/scorecard.js';
import { useMatch } from '../useMatch.js';
import { team } from '../lib/teams.js';
import { useApp } from '../lib/app.js';
import { Link } from '../lib/router.jsx';
import { useMedia, usePredictions } from '../lib/hooks.js';
import { Frame } from '../components/Frame.jsx';
import { Hero, MiniScore } from '../components/Hero.jsx';
import { Feed } from '../components/Feed.jsx';
import { Scorecard } from '../components/Scorecard.jsx';
import { Predict } from '../components/Predict.jsx';
import { FinishedBoard } from '../components/FinishedBoard.jsx';
import { Chat } from '../components/Chat.jsx';
import { Ask } from '../components/Ask.jsx';
import { MatchControl } from '../components/MatchControl.jsx';
import { Crest, Empty, Tabs } from '../components/ui.jsx';
import { NotFound } from './NotFound.jsx';
import { locale, t } from '../i18n/index.js';
import { pageTitle } from '../lib/title.js';

// Charts are only fetched by those who open the Stats tab.
const Insights = lazy(() => import('../components/Insights.jsx').then((m) => ({ default: m.Insights })));

const MATCH_TABS = [{ id: 'live', Icon: Radio }, { id: 'scorecard', Icon: ClipboardList }, { id: 'stats', Icon: ChartColumn }];
const FAN_TABS = [{ id: 'predict', Icon: Target }, { id: 'chat', Icon: MessagesSquare }, { id: 'ask', Icon: Sparkles }];
const named = (tabs) => tabs.map((tab) => ({ ...tab, name: t(`tab.${tab.id}`) }));
const PLAYING = ['live', 'innings_break', 'upcoming', 'scheduled'];
const when = (date) => new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(date));

const Skeleton = () => (
  <div className="skeleton" role="status" aria-label={t('match.loading')}>
    <div className="bone tall" /><div className="bone" /><div className="bone" /><div className="bone" />
  </div>
);

/** Before the first ball of a scheduled match. */
function Fixture({ info }) {
  return (
    <section className="card fixture" aria-label={t('hero.scoreboard')}>
      <p className="label">{t(info.status === 'abandoned' ? 'match.abandoned' : 'match.upcoming')}</p>
      <div className="fixture-teams" translate="no">
        {info.teams.map((name) => <span key={name}><Crest name={name} size={48} />{name}</span>)}
      </div>
      <p className="hint" translate={info.venue || info.startsAt ? 'no' : undefined}>
        {[info.venue, info.startsAt && when(info.startsAt)].filter(Boolean).join(' · ') || t('match.waiting')}
      </p>
    </section>
  );
}

export function MatchPage({ id }) {
  const { session, notify, login } = useApp();
  const match = useMatch(id);
  const wide = useMedia('(min-width: 800px)');
  const [matchTab, setMatchTab] = useState('live');
  const [fanTab, setFanTab] = useState('predict');
  const [phoneTab, setPhoneTab] = useState('live');
  const [askLog, setAskLog] = useState([]);
  const [scrolled, setScrolled] = useState(false);
  const heroEnd = useRef(null);

  const info = match.match;
  const playing = Boolean(info) && PLAYING.includes(info.status);
  const inn = currentInnings(match.state);
  const predictions = usePredictions(playing ? session : null, `${inn?.innings}-${inn?.overRunsList.length}`, notify);
  const loading = match.status === 'loading' && !match.state;
  const failed = match.status === 'error' && !match.state;
  const fans = playing ? FAN_TABS : [];
  const phoneTabs = [...MATCH_TABS, ...fans];

  // The score in the browser tab, for fans who are looking at something else.
  useEffect(() => {
    document.title = inn
      ? pageTitle(`${team(inn.battingTeam).code} ${inn.runs}/${inn.wickets} (${inn.overs})`)
      : pageTitle(info?.name ?? t('tab.match'));
  }, [inn, info?.name]);

  // Phones: show the slim score once the hero has scrolled away.
  useEffect(() => {
    if (!heroEnd.current) return undefined;
    const observer = new IntersectionObserver(([e]) => setScrolled(!e.isIntersecting && e.boundingClientRect.top < 80));
    observer.observe(heroEnd.current);
    return () => observer.disconnect();
  }, [loading, failed]);

  if (match.status === 'missing') return <NotFound title={t('match.missing')} />;

  async function share() {
    const url = `${location.origin}/matches/${id}`;
    try {
      if (navigator.share) await navigator.share({ title: document.title, url });
      else {
        await navigator.clipboard.writeText(url);
        notify(t('match.linkCopied'), 'good');
      }
    } catch (e) {
      if (e.name !== 'AbortError') notify(url);
    }
  }

  const heading = (tab) => <h2 className="sr-only">{t(`tab.${tab}`)}</h2>;
  const panel = (tab) => {
    if (tab === 'live') {
      if (!playing && !match.balls.length) {
        return <Empty Icon={Radio} title={t('match.noBalls')}>{t('match.noBallsNote')}</Empty>;
      }
      return <Feed state={match.state} balls={match.balls} summaries={match.summaries} liveFrom={match.liveFrom} />;
    }
    if (tab === 'scorecard') return <Scorecard state={match.state} notify={notify} />;
    if (tab === 'stats') {
      return (
        <>
          <Suspense fallback={<div className="skeleton" role="status" aria-label={t('common.loading')}><div className="bone" /></div>}>
            <Insights state={match.state} balls={match.balls} />
          </Suspense>
          {info && !playing && <FinishedBoard />}
        </>
      );
    }
    if (tab === 'predict') {
      return (
        <Predict state={match.state} repeats={info?.repeats} leaderboard={match.leaderboard} session={session}
          onLogin={login} predictions={predictions} />
      );
    }
    if (tab === 'chat') {
      return (
        <Chat messages={match.chat} run={match.state?.run} more={match.moreChat} slowSeconds={match.slowSeconds} session={session} onLogin={login}
          onSent={match.addChat} onOlder={match.olderChat} onChange={match.changeChat} />
      );
    }
    return <Ask log={askLog} setLog={setAskLog} />;
  };

  function changePhoneTab(tab) {
    setPhoneTab(tab);
    scrollTo({ top: 0 });
  }

  const problem = (match.status === 'reconnecting' && t('match.lost'))
    || (match.status === 'error' && match.state && t('match.offlineScore'));
  const banner = problem && match.receivedAt
    ? `${problem} ${t('offline.updated', { time: new Intl.DateTimeFormat(locale(), { hour: 'numeric', minute: '2-digit' }).format(match.receivedAt) })}`
    : problem;
  const pill = match.status === 'finished' ? (info.status === 'abandoned' ? 'abandoned' : 'finished')
    : match.status === 'live' && info?.status === 'scheduled' && !match.state ? 'upcoming' : match.status;
  const current = phoneTabs.some((tab) => tab.id === phoneTab) ? phoneTab : 'live';

  return (
    <>
      <Frame status={pill}
        subtitle={info?.repeats === false ? <span translate="no">{info.name}</span>
          : [t('common.competition'), match.state?.run && t('common.matchNumber', { number: match.state.run })].filter(Boolean).join(' · ')}
        className={`layout${fans.length ? '' : ' layout-solo'}`}
        banner={banner && (
          <div className="banner" role="status">
            <WifiOff size={16} aria-hidden="true" /> {banner}
            {match.status === 'error' && (
              <button type="button" onClick={match.retry}><RefreshCw size={14} aria-hidden="true" /> {t('match.retry')}</button>
            )}
          </div>
        )}>
        {failed ? (
          <div className="fail">
            <Empty Icon={WifiOff} title={t('match.unreachable')} action={(
              <button type="button" className="btn btn-primary" onClick={match.retry}>
                <RefreshCw size={16} aria-hidden="true" /> {t('common.tryAgain')}
              </button>
            )}>{t('match.unreachableNote')}</Empty>
          </div>
        ) : loading ? <Skeleton /> : (
          <>
            <div className="primary">
              {!match.state?.innings.length && info && !info.repeats ? <Fixture info={info} /> : (
                <Hero state={match.state} lastBall={match.balls.at(-1)} liveFrom={match.liveFrom}
                  lastOutcome={match.lastOutcome} compact={!wide && current !== 'live'} onShare={share} />
              )}
              <div ref={heroEnd} />
              {session?.user.role === 'admin' && playing && info.source === 'simulator' && <MatchControl notify={notify} />}
              {session?.user.role === 'admin' && info && info.source && info.source !== 'simulator' && (
                <Link className="btn wide scorer-link" to={`/admin/score/${id}`}>{t('match.scorer')}</Link>
              )}
              {wide ? (
                <>
                  <Tabs items={named(MATCH_TABS)} value={matchTab} onChange={setMatchTab} label={t('tab.match')} panel="match-panel" />
                  <div id="match-panel" role="tabpanel" aria-labelledby={`tab-${matchTab}`}>{heading(matchTab)}{panel(matchTab)}</div>
                </>
              ) : (
                <div id="phone-panel" role="tabpanel" aria-labelledby={`tab-${current}`} className={`phone-panel on-${current}`}>
                  {heading(current)}{panel(current)}
                </div>
              )}
            </div>
            {wide && fans.length > 0 && (
              <aside className="rail" aria-label={t('tab.fanZone')}>
                <Tabs items={named(FAN_TABS)} value={fanTab} onChange={setFanTab} label={t('tab.fanZone')} panel="fan-panel" />
                <div id="fan-panel" role="tabpanel" aria-labelledby={`tab-${fanTab}`} className={`rail-panel on-${fanTab}`}>
                  {heading(fanTab)}{panel(fanTab)}
                </div>
              </aside>
            )}
          </>
        )}
      </Frame>

      {!wide && !loading && !failed && (
        <>
          <MiniScore state={match.state} visible={scrolled} />
          <nav aria-label={t('tab.sections')}>
            <Tabs items={named(phoneTabs)} value={current} onChange={changePhoneTab} label={t('tab.sections')} panel="phone-panel"
              className={`bottomnav tabs-${phoneTabs.length}`} />
          </nav>
        </>
      )}
    </>
  );
}
