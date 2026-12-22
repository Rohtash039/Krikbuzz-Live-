import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { useMatch } from './useMatch.js';
import { Scoreboard, Feed, Scorecard } from './components/Scoreboard.jsx';
import { Predict } from './components/Predict.jsx';
import { Chat } from './components/Chat.jsx';
import { Ask } from './components/Ask.jsx';
import { AuthDialog } from './components/Account.jsx';
import { Alerts } from './components/Alerts.jsx';

const TABS = ['Live', 'Scorecard', 'Predict', 'Chat', 'Ask'];
const BANNERS = {
  reconnecting: 'Connection lost. Reconnecting; you will not miss a ball.',
  error: "Can't reach the server. Showing the last saved score.",
};

function useSession() {
  const [session, setSession] = useState(() => {
    try { return JSON.parse(localStorage.getItem('session')); } catch { return null; }
  });
  useEffect(() => {
    if (session) localStorage.setItem('session', JSON.stringify(session));
    else localStorage.removeItem('session');
  }, [session]);
  // Drop a stored token that the server no longer accepts.
  useEffect(() => {
    if (session) api('/auth/me', { token: session.token }).catch((e) => e.status === 401 && setSession(null));
  }, []);
  return [session, setSession];
}

export function App() {
  const match = useMatch();
  const [session, setSession] = useSession();
  const [tab, setTab] = useState('Live');
  const [authOpen, setAuthOpen] = useState(false);
  const tabs = useRef({});

  function onTabKey(event) {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    const next = TABS[(TABS.indexOf(tab) + step + TABS.length) % TABS.length];
    setTab(next);
    tabs.current[next].focus();
  }

  const login = () => setAuthOpen(true);
  const loading = match.status === 'loading' && !match.state;

  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <header>
        <h1>Krikbuzz <em>Live</em></h1>
        <span className={`dot ${match.status}`}>{match.status === 'live' ? 'Live' : 'Offline'}</span>
        <Alerts />
        {session
          ? <button type="button" className="ghost" onClick={() => setSession(null)} title={session.user.name}>Log out</button>
          : <button type="button" className="ghost" onClick={login}>Log in</button>}
      </header>

      {BANNERS[match.status] && (
        <div className="banner" role="status">
          {BANNERS[match.status]}
          {match.status === 'error' && <button type="button" onClick={match.retry}>Retry now</button>}
        </div>
      )}

      {loading
        ? <div className="skeleton" role="status" aria-label="Loading match" />
        : <Scoreboard state={match.state} lastBall={match.balls.at(-1)} />}

      <nav role="tablist" aria-label="Match sections" onKeyDown={onTabKey}>
        {TABS.map((name) => (
          <button key={name} ref={(el) => { tabs.current[name] = el; }} type="button" role="tab" id={`tab-${name}`}
            aria-selected={tab === name} aria-controls="main" tabIndex={tab === name ? 0 : -1}
            onClick={() => setTab(name)}>{name}</button>
        ))}
      </nav>

      <main id="main" role="tabpanel" aria-labelledby={`tab-${tab}`} tabIndex={-1}>
        {loading && <p className="empty">Loading the match…</p>}
        {!loading && tab === 'Live' && <Feed balls={match.balls} summaries={match.summaries} />}
        {!loading && tab === 'Scorecard' && <Scorecard state={match.state} />}
        {!loading && tab === 'Predict' && (
          <Predict state={match.state} leaderboard={match.leaderboard} session={session} onLogin={login} />
        )}
        {!loading && tab === 'Chat' && (
          <Chat messages={match.chat} session={session} onLogin={login} onSent={match.addChat} />
        )}
        {!loading && tab === 'Ask' && <Ask />}
      </main>

      <AuthDialog open={authOpen} onClose={() => setAuthOpen(false)} onSession={setSession} />
    </>
  );
}
