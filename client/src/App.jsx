import { useEffect, useRef, useState } from 'react';
import { ChartColumn, ClipboardList, MessagesSquare, Radio, RefreshCw, Sparkles, Target, WifiOff } from 'lucide-react';
import { currentInnings } from '../../shared/scorecard.js';
import { useMatch } from './useMatch.js';
import { confirmEmail, signOut } from './api.js';
import { useEmailLink } from './lib/emailLink.js';
import { AccountDialog } from './components/AccountDialog.jsx';
import { team } from './lib/teams.js';
import { useMedia, usePredictions, useSession, useToasts } from './lib/hooks.js';
import { Header } from './components/Header.jsx';
import { Hero, MiniScore } from './components/Hero.jsx';
import { Feed } from './components/Feed.jsx';
import { Scorecard } from './components/Scorecard.jsx';
import { Insights } from './components/Insights.jsx';
import { Predict } from './components/Predict.jsx';
import { Chat } from './components/Chat.jsx';
import { Ask } from './components/Ask.jsx';
import { AuthDialog } from './components/AuthDialog.jsx';
import { MatchControl } from './components/MatchControl.jsx';
import { Empty, Tabs, Toasts } from './components/ui.jsx';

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

const Skeleton = () => (
  <div className="skeleton" role="status" aria-label="Loading match">
    <div className="bone tall" /><div className="bone" /><div className="bone" /><div className="bone" />
  </div>
);

export function App() {
  const match = useMatch();
  const session = useSession();
  const [toasts, notify] = useToasts();
  const wide = useMedia('(min-width: 800px)');
  const [matchTab, setMatchTab] = useState('live');
  const [fanTab, setFanTab] = useState('predict');
  const [phoneTab, setPhoneTab] = useState('live');
  const [authOpen, setAuthOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const link = useEmailLink();
  const [askLog, setAskLog] = useState([]);
  const [scrolled, setScrolled] = useState(false);
  const heroEnd = useRef(null);

  const inn = currentInnings(match.state);
  const predictions = usePredictions(session, `${inn?.innings}-${inn?.overRunsList.length}`, notify);
  const login = () => setAuthOpen(true);
  const loading = match.status === 'loading' && !match.state;
  const failed = match.status === 'error' && !match.state;

  useEffect(() => {
    if (link?.kind === 'reset') setAuthOpen(true);
    if (link?.kind === 'verify') {
      confirmEmail(link.token).then(() => notify('Email confirmed.', 'good'), (e) => notify(e.message, 'bad'));
    }
  }, [link]);

  // The score in the browser tab, for fans who are looking at something else.
  useEffect(() => {
    document.title = inn
      ? `${team(inn.battingTeam).code} ${inn.runs}/${inn.wickets} (${inn.overs}) · Krikbuzz Live`
      : 'Krikbuzz Live';
  }, [inn?.battingTeam, inn?.runs, inn?.wickets, inn?.overs]);

  // Phones: show the slim score once the hero has scrolled away.
  useEffect(() => {
    if (!heroEnd.current) return undefined;
    const observer = new IntersectionObserver(([e]) => setScrolled(!e.isIntersecting && e.boundingClientRect.top < 80));
    observer.observe(heroEnd.current);
    return () => observer.disconnect();
  }, [loading, failed]);

  const heading = (id) => <h2 className="sr-only">{[...MATCH_TABS, ...FAN_TABS].find((t) => t.id === id).name}</h2>;
  const panel = (id) => {
    if (id === 'live') return <Feed state={match.state} balls={match.balls} summaries={match.summaries} liveFrom={match.liveFrom} />;
    if (id === 'scorecard') return <Scorecard state={match.state} notify={notify} />;
    if (id === 'stats') return <Insights state={match.state} balls={match.balls} />;
    if (id === 'predict') {
      return <Predict state={match.state} leaderboard={match.leaderboard} session={session} onLogin={login} predictions={predictions} />;
    }
    if (id === 'chat') return <Chat messages={match.chat} session={session} onLogin={login} onSent={match.addChat} />;
    return <Ask log={askLog} setLog={setAskLog} />;
  };

  function changePhoneTab(id) {
    setPhoneTab(id);
    scrollTo({ top: 0 });
  }

  const banner = match.status === 'reconnecting' ? 'Connection lost. Reconnecting; you will not miss a ball.'
    : match.status === 'error' && match.state ? 'You are offline. Showing the last saved score.' : null;

  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <Header status={match.status} matchNumber={match.state?.run} session={session} onLogin={login}
        onAccount={() => setAccountOpen(true)}
        onLogout={(options) => signOut(options).catch((e) => notify(e.message, 'bad'))} notify={notify} />

      {banner && (
        <div className="banner" role="status">
          <WifiOff size={16} aria-hidden="true" /> {banner}
          {match.status === 'error' && (
            <button type="button" onClick={match.retry}><RefreshCw size={14} aria-hidden="true" /> Retry</button>
          )}
        </div>
      )}

      <main id="main" className="layout" tabIndex={-1}>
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
              <Hero state={match.state} lastBall={match.balls.at(-1)} liveFrom={match.liveFrom}
                lastResult={match.lastResult} compact={!wide && phoneTab !== 'live'} />
              <div ref={heroEnd} />
              {session?.user.role === 'admin' && <MatchControl notify={notify} />}
              {wide ? (
                <>
                  <Tabs items={MATCH_TABS} value={matchTab} onChange={setMatchTab} label="Match" panel="match-panel" />
                  <div id="match-panel" role="tabpanel" aria-labelledby={`tab-${matchTab}`}>{heading(matchTab)}{panel(matchTab)}</div>
                </>
              ) : (
                <div id="phone-panel" role="tabpanel" aria-labelledby={`tab-${phoneTab}`} className={`phone-panel on-${phoneTab}`}>
                  {heading(phoneTab)}{panel(phoneTab)}
                </div>
              )}
            </div>
            {wide && (
              <aside className="rail" aria-label="Fan zone">
                <Tabs items={FAN_TABS} value={fanTab} onChange={setFanTab} label="Fan zone" panel="fan-panel" />
                <div id="fan-panel" role="tabpanel" aria-labelledby={`tab-${fanTab}`} className={`rail-panel on-${fanTab}`}>
                  {heading(fanTab)}{panel(fanTab)}
                </div>
              </aside>
            )}
          </>
        )}
      </main>

      {!wide && !loading && !failed && (
        <>
          <MiniScore state={match.state} visible={scrolled} />
          <nav aria-label="Sections">
            <Tabs items={[...MATCH_TABS, ...FAN_TABS]} value={phoneTab} onChange={changePhoneTab} label="Sections"
              panel="phone-panel" className="bottomnav" />
          </nav>
        </>
      )}

      <Toasts toasts={toasts} />
      <AuthDialog open={authOpen} resetToken={link?.kind === 'reset' ? link.token : null} onClose={() => setAuthOpen(false)}
        onSession={(s) => notify(`Welcome, ${s.user.name}.`, 'good')} />
      <AccountDialog open={accountOpen} session={session} onClose={() => setAccountOpen(false)} notify={notify} />
    </>
  );
}
