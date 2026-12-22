import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, X } from 'lucide-react';
import { api } from '../api.js';
import { Logo } from './Header.jsx';

export function AuthDialog({ open, onClose, onSession }) {
  const ref = useRef(null);
  const [mode, setMode] = useState('login');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reveal, setReveal] = useState(false);

  useEffect(() => {
    if (open) ref.current.showModal();
    else ref.current.close();
  }, [open]);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const body = Object.fromEntries(new FormData(event.target));
      onSession(await api(`/auth/${mode}`, { body }));
      event.target.reset();
      onClose();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const choose = (next) => { setMode(next); setError(''); };

  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="auth-title"
      onClick={(e) => e.target === ref.current && onClose()}>
      <div className="dialog-body">
        <button type="button" className="icon-btn close" onClick={onClose} aria-label="Close"><X size={18} aria-hidden="true" /></button>
        <Logo size={44} />
        <h2 id="auth-title">{mode === 'login' ? 'Welcome back' : 'Join the crowd'}</h2>
        <p>Predict every over, climb the leaderboard and chat with other fans.</p>

        <div className="segmented full" role="group" aria-label="Account">
          <button type="button" aria-pressed={mode === 'login'} onClick={() => choose('login')}>Log in</button>
          <button type="button" aria-pressed={mode === 'signup'} onClick={() => choose('signup')}>Sign up</button>
        </div>

        <form onSubmit={submit}>
          {mode === 'signup' && (
            <label>Name<input name="name" required maxLength={40} autoComplete="nickname" placeholder="What fans will see" /></label>
          )}
          <label>Email<input name="email" type="email" required autoComplete="email" placeholder="you@example.com" /></label>
          <label>Password
            <span className="password">
              <input name="password" type={reveal ? 'text' : 'password'} required minLength={mode === 'signup' ? 6 : 1}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                placeholder={mode === 'signup' ? 'At least 6 characters' : ''} />
              <button type="button" onClick={() => setReveal((r) => !r)} aria-label={reveal ? 'Hide password' : 'Show password'}>
                {reveal ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
              </button>
            </span>
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <button type="submit" className="btn btn-primary wide" disabled={busy}>
            {busy ? 'One moment…' : mode === 'login' ? 'Log in' : 'Create account'}
          </button>
        </form>
      </div>
    </dialog>
  );
}
