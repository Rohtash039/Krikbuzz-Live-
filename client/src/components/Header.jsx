import { useEffect, useRef, useState } from 'react';
import { LogOut, MonitorX, Settings, User } from 'lucide-react';
import { Alerts } from './Alerts.jsx';
import { Avatar } from './ui.jsx';

export function Logo({ size = 30 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="15" fill="var(--accent)" />
      <path d="M7.5 24.5C17 22 22 17 24.5 7.5" fill="none" stroke="#0a0d14" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M11 27C20.5 24.5 24.5 20.5 27 11M5 21C14.5 18.5 18.5 14.5 21 5" fill="none" stroke="#0a0d14"
        strokeWidth="1.2" strokeDasharray="1.5 2.2" strokeLinecap="round" />
    </svg>
  );
}

const STATUS = { live: 'Live', loading: 'Connecting', reconnecting: 'Reconnecting', error: 'Offline' };

export function Header({ status, matchNumber, session, onLogin, onLogout, onAccount, notify }) {
  const leave = (options) => { setMenu(false); onLogout(options); };
  const [menu, setMenu] = useState(false);
  const box = useRef(null);

  useEffect(() => {
    if (!menu) return undefined;
    const close = (e) => (e.type === 'keydown' ? e.key === 'Escape' : !box.current.contains(e.target)) && setMenu(false);
    addEventListener('pointerdown', close);
    addEventListener('keydown', close);
    return () => {
      removeEventListener('pointerdown', close);
      removeEventListener('keydown', close);
    };
  }, [menu]);

  return (
    <header className="topbar">
      <div className="topbar-in">
        <h1 className="sr-only">Krikbuzz Live match centre</h1>
        <a className="brand" href="/">
          <Logo />
          <span>krikbuzz</span>
        </a>
        <p className="competition">
          Krikbuzz Premier T20{matchNumber ? <span> · Match {matchNumber}</span> : null}
        </p>
        <span className={`status status-${status}`}>{STATUS[status]}</span>
        <Alerts notify={notify} />
        {session ? (
          <div className="account" ref={box}>
            <button type="button" className="icon-btn avatar-btn" aria-haspopup="true" aria-expanded={menu}
              aria-label={`Account: ${session.user.name}`} onClick={() => setMenu((m) => !m)}>
              <Avatar name={session.user.name} seed={session.user.id} size={32} />
            </button>
            {menu && (
              <div className="menu">
                <strong>{session.user.name}</strong>
                <span>{session.user.email}</span>
                {session.user.role === 'admin' && <span className="badge">Admin</span>}
                {session.user.role === 'moderator' && <span className="badge">Moderator</span>}
                <button type="button" onClick={() => { setMenu(false); onAccount(); }}>
                  <Settings size={16} aria-hidden="true" /> Account settings
                </button>
                <button type="button" onClick={() => leave()}>
                  <LogOut size={16} aria-hidden="true" /> Log out
                </button>
                <button type="button" onClick={() => leave({ everywhere: true })}>
                  <MonitorX size={16} aria-hidden="true" /> Log out everywhere
                </button>
              </div>
            )}
          </div>
        ) : (
          <button type="button" className="btn btn-primary btn-sm" onClick={onLogin}>
            <User size={16} aria-hidden="true" /> Log in
          </button>
        )}
      </div>
    </header>
  );
}
