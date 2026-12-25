import { useEffect, useState } from 'react';
import { api, signIn } from '../api.js';
import { Logo } from './Header.jsx';
import { Dialog } from './Dialog.jsx';
import { PasswordField } from './PasswordField.jsx';
import { t } from '../i18n/index.js';

// Title, introduction and button of each screen.
const SCREENS = {
  login: ['auth.loginTitle', 'auth.intro', 'nav.logIn'],
  signup: ['auth.signupTitle', 'auth.intro', 'auth.create'],
  forgot: ['auth.forgotTitle', 'auth.forgotIntro', 'auth.sendLink'],
  reset: ['auth.resetTitle', 'auth.resetIntro', 'auth.savePassword'],
};

export function AuthDialog({ open, resetToken, onClose, onSession }) {
  const [mode, setMode] = useState('login');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [title, intro, action] = SCREENS[mode].map((key) => t(key));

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
        choose('login', t('auth.linkSent'));
      } else if (mode === 'reset') {
        await api('/auth/reset', { body: { ...body, token: resetToken } });
        choose('login', t('auth.passwordChanged'));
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
        <div className="segmented full" role="group" aria-label={t('auth.account')}>
          <button type="button" aria-pressed={mode === 'login'} onClick={() => choose('login')}>{t('nav.logIn')}</button>
          <button type="button" aria-pressed={mode === 'signup'} onClick={() => choose('signup')}>{t('auth.signUp')}</button>
        </div>
      )}

      <form key={mode} onSubmit={submit}>
        {mode === 'signup' && (
          <label>{t('auth.name')}<input name="name" required maxLength={40} autoComplete="nickname" placeholder={t('auth.nameHint')} /></label>
        )}
        {mode !== 'reset' && (
          <label>{t('auth.email')}<input translate="no" name="email" type="email" required autoComplete="email" placeholder="you@example.com" /></label>
        )}
        {mode !== 'forgot' && (
          <PasswordField label={t(mode === 'reset' ? 'auth.newPassword' : 'auth.password')} fresh={mode !== 'login'} />
        )}
        {error && <p className="error" role="alert">{error}</p>}
        {note && <p className="note" role="status">{note}</p>}
        <button type="submit" className="btn btn-primary wide" disabled={busy}>{busy ? t('auth.wait') : action}</button>
        {mode === 'signup' && (
          // In a new tab, so a half-filled form is not lost.
          <p className="legal-links">
            <a href="/terms" target="_blank" rel="noreferrer">{t('legal.terms')}</a>
            <a href="/privacy" target="_blank" rel="noreferrer">{t('legal.privacy')}</a>
          </p>
        )}
        {mode === 'login' && <button type="button" className="link" onClick={() => choose('forgot')}>{t('auth.forgotLink')}</button>}
        {(mode === 'forgot' || mode === 'reset') && (
          <button type="button" className="link" onClick={() => choose('login')}>{t('auth.back')}</button>
        )}
      </form>
    </Dialog>
  );
}
