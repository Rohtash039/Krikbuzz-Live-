import { useEffect, useState } from 'react';
import { api, signIn } from '../api.js';
import { Logo } from './Header.jsx';
import { Dialog } from './Dialog.jsx';
import { PasswordField } from './PasswordField.jsx';

const SCREENS = {
  login: ['Welcome back', 'Predict every over, climb the leaderboard and chat with other fans.', 'Log in'],
  signup: ['Join the crowd', 'Predict every over, climb the leaderboard and chat with other fans.', 'Create account'],
  forgot: ['Forgot your password?', 'Tell us your email and we will send a link to choose a new one.', 'Send the link'],
  reset: ['Choose a new password', 'You will be logged out everywhere else.', 'Save password'],
};

export function AuthDialog({ open, resetToken, onClose, onSession }) {
  const [mode, setMode] = useState('login');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [title, intro, action] = SCREENS[mode];

  const choose = (next, message = '') => { setMode(next); setError(''); setNote(message); };
  useEffect(() => {
    if (resetToken) choose('reset');
  }, [resetToken]);

  async function submit(event) {
    event.preventDefault();
    const form = event.target;
    const body = Object.fromEntries(new FormData(form));
    setBusy(true);
    setError('');
    setNote('');
    try {
      if (mode === 'forgot') {
        await api('/auth/forgot', { body });
        choose('login', 'If that email has an account, a link is on its way.');
      } else if (mode === 'reset') {
        await api('/auth/reset', { body: { ...body, token: resetToken } });
        choose('login', 'Password changed. Log in with the new one.');
      } else {
        onSession(await signIn(mode, body));
        onClose();
      }
      form.reset();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onClose={onClose} labelledBy="auth-title">
      <Logo size={44} />
      <h2 id="auth-title">{title}</h2>
      <p>{intro}</p>

      {(mode === 'login' || mode === 'signup') && (
        <div className="segmented full" role="group" aria-label="Account">
          <button type="button" aria-pressed={mode === 'login'} onClick={() => choose('login')}>Log in</button>
          <button type="button" aria-pressed={mode === 'signup'} onClick={() => choose('signup')}>Sign up</button>
        </div>
      )}

      <form key={mode} onSubmit={submit}>
        {mode === 'signup' && (
          <label>Name<input name="name" required maxLength={40} autoComplete="nickname" placeholder="What fans will see" /></label>
        )}
        {mode !== 'reset' && (
          <label>Email<input name="email" type="email" required autoComplete="email" placeholder="you@example.com" /></label>
        )}
        {mode !== 'forgot' && (
          <PasswordField label={mode === 'reset' ? 'New password' : 'Password'} fresh={mode !== 'login'} />
        )}
        {error && <p className="error" role="alert">{error}</p>}
        {note && <p className="note" role="status">{note}</p>}
        <button type="submit" className="btn btn-primary wide" disabled={busy}>{busy ? 'One moment…' : action}</button>
        {mode === 'login' && <button type="button" className="link" onClick={() => choose('forgot')}>Forgot your password?</button>}
        {(mode === 'forgot' || mode === 'reset') && (
          <button type="button" className="link" onClick={() => choose('login')}>Back to log in</button>
        )}
      </form>
    </Dialog>
  );
}
