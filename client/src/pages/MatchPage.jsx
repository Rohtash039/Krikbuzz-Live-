import { useEffect, useRef, useState } from 'react';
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
import { Insights } from '../components/Insights.jsx';
import { Predict } from '../components/Predict.jsx';
import { Chat } from '../components/Chat.jsx';
import { Ask } from '../components/Ask.jsx';
import { MatchControl } from '../components/MatchControl.jsx';
import { Crest, Empty, Tabs } from '../components/ui.jsx';
import { NotFound } from './NotFound.jsx';

const MATCH_TABS = [
  { id: 'live', name: 'Live', Icon: Radio },
  { id: 'scorecard', name: 'Scorecard', Icon: ClipboardList },
  { id: 'stats', name: 'Stats', Icon: ChartColumn },
];
const FAN_TABS = [
  { id: 'predict', name: 'Predict', Icon: Target },
  { id: 'chat', name: 'Chat', Icon: MessagesSquare },
  { id: 'ask', name: 'Ask AI', Icon: Sparkles },
];
const PLAYING = ['live', 'innings_break', 'upcoming', 'scheduled'];
const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

const Skeleton = () => (
  <div className="skeleton" role="status" aria-label="Loading match">
    <div className="bone tall" /><div className="bone" /><div className="bone" /><div className="bone" />
  </div>
);

/** Before the first ball of a scheduled match. */
function Fixture({ info }) {
  return (
    <section className="card fixture" aria-label="Scoreboard">
      <p className="label">{info.status === 'abandoned' ? 'Abandoned' : 'Upcoming'}</p>
      <div className="fixture-teams">
        {info.teams.map((name) => <span key={name}><Crest name={name} size={48} />{name}</span>)}
      </div>
      <p className="hint">
        {[info.venue, info.startsAt && when.format(new Date(info.startsAt))].filter(Boolean).join(' · ') || 'Waiting for the first ball'}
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
      ? `${team(inn.battingTeam).code} ${inn.runs}/${inn.wickets} (${inn.overs}) · Krikbuzz Live`
      : `${info?.name ?? 'Match'} · Krikbuzz Live`;
  }, [inn?.battingTeam, inn?.runs, inn?.wickets, inn?.overs, info?.name]);

  // Phones: show the slim score once the hero has scrolled away.
  useEffect(() => {
    if (!heroEnd.current) return undefined;
    const observer = new IntersectionObserver(([e]) => setScrolled(!e.isIntersecting && e.boundingClientRect.top < 80));
    observer.observe(heroEnd.current);
    return () => observer.disconnect();
  }, [loading, failed]);

  if (match.status === 'missing') return <NotFound title="That match does not exist" />;

  async function share() {
    const url = `${location.origin}/matches/${id}`;
    try {
      if (navigator.share) await navigator.share({ title: document.title, url });
      else {
        await navigator.clipboard.writeText(url);
        notify('Link copied', 'good');
      }
    } catch (e) {
      if (e.name !== 'AbortError') notify(url);
    }
  }

  const heading = (tab) => <h2 className="sr-only">{[...MATCH_TABS, ...FAN_TABS].find((t) => t.id === tab).name}</h2>;
  const panel = (tab) => {
    if (tab === 'live') {
      if (!playing && !match.balls.length) {
        return <Empty Icon={Radio} title="No ball-by-ball">The scorecard and charts of this match are kept.</Empty>;
      }
      return <Feed state={match.state} balls={match.balls} summaries={match.summaries} liveFrom={match.liveFrom} />;
    }
    if (tab === 'scorecard') return <Scorecard state={match.state} notify={notify} />;
    if (tab === 'stats') return <Insights state={match.state} balls={match.balls} />;
    if (tab === 'predict') {
      return (
        <Predict state={match.state} repeats={info?.repeats} leaderboard={match.leaderboard} session={session}
          onLogin={login} predictions={predictions} />
      );
    }
    if (tab === 'chat') return <Chat messages={match.chat} session={session} onLogin={login} onSent={match.addChat} />;
    return <Ask log={askLog} setLog={setAskLog} />;
  };

  function changePhoneTab(tab) {
    setPhoneTab(tab);
    scrollTo({ top: 0 });
  }

  const banner = (match.status === 'reconnecting' && 'Connection lost. Reconnecting; you will not miss a ball.')
    || (match.status === 'error' && match.state && 'You are offline. Showing the last saved score.');
  const pill = match.status === 'finished' ? (info.status === 'abandoned' ? 'abandoned' : 'finished')
    : match.status === 'live' && info?.status === 'scheduled' && !match.state ? 'upcoming' : match.status;
  const current = phoneTabs.some((t) => t.id === phoneTab) ? phoneTab : 'live';

  return (
    <>
      <Frame status={pill}
        subtitle={info?.repeats === false ? info.name : `Krikbuzz Premier T20${match.state?.run ? ` · Match ${match.state.run}` : ''}`}
        className={`layout${fans.length ? '' : ' layout-solo'}`}
        banner={banner && (
          <div className="banner" role="status">
            <WifiOff size={16} aria-hidden="true" /> {banner}
            {match.status === 'error' && (
              <button type="button" onClick={match.retry}><RefreshCw size={14} aria-hidden="true" /> Retry</button>
            )}
          </div>
        )}>
        {failed ? (
          <div className="fail">
            <Empty Icon={WifiOff} title="We can't reach the match" action={(
              <button type="button" className="btn btn-primary" onClick={match.retry}>
                <RefreshCw size={16} aria-hidden="true" /> Try again
              </button>
            )}>Check your connection. We will keep trying.</Empty>
          </div>
        ) : loading ? <Skeleton /> : (
          <>
            <div className="primary">
              {!match.state?.innings.length && info && !info.repeats ? <Fixture info={info} /> : (
                <Hero state={match.state} lastBall={match.balls.at(-1)} liveFrom={match.liveFrom}
                  lastResult={match.lastResult} compact={!wide && current !== 'live'} onShare={share} />
              )}
              <div ref={heroEnd} />
              {session?.user.role === 'admin' && playing && info.source === 'simulator' && <MatchControl notify={notify} />}
              {session?.user.role === 'admin' && info && info.source && info.source !== 'simulator' && (
                <Link className="btn wide scorer-link" to={`/admin/score/${id}`}>Open the scorer console</Link>
              )}
              {wide ? (
                <>
                  <Tabs items={MATCH_TABS} value={matchTab} onChange={setMatchTab} label="Match" panel="match-panel" />
                  <div id="match-panel" role="tabpanel" aria-labelledby={`tab-${matchTab}`}>{heading(matchTab)}{panel(matchTab)}</div>
                </>
              ) : (
                <div id="phone-panel" role="tabpanel" aria-labelledby={`tab-${current}`} className={`phone-panel on-${current}`}>
                  {heading(current)}{panel(current)}
                </div>
              )}
            </div>
            {wide && fans.length > 0 && (
              <aside className="rail" aria-label="Fan zone">
                <Tabs items={FAN_TABS} value={fanTab} onChange={setFanTab} label="Fan zone" panel="fan-panel" />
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
          <nav aria-label="Sections">
            <Tabs items={phoneTabs} value={current} onChange={changePhoneTab} label="Sections" panel="phone-panel"
              className={`bottomnav tabs-${phoneTabs.length}`} />
          </nav>
        </>
      )}
    </>
  );
}
