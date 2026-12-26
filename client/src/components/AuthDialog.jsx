import { useEffect, useState } from 'react';
import { api, authProviders, signIn, startGoogleSignIn } from '../api.js';
import { Logo } from './Header.jsx';
import { PasswordField } from './PasswordField.jsx';
import { t } from '../i18n/index.js';

// Title, introduction and button of each screen.
const SCREENS = {
  login: ['auth.loginTitle', 'auth.intro', 'nav.logIn'],
  signup: ['auth.signupTitle', 'auth.intro', 'auth.create'],
  forgot: ['auth.forgotTitle', 'auth.forgotIntro', 'auth.sendLink'],
  reset: ['auth.resetTitle', 'auth.resetIntro', 'auth.savePassword'],
};

const GOOGLE_ERRORS = {
  not_configured: 'auth.googleNotConfigured',
  cancelled: 'auth.googleCancelled',
  banned: 'auth.googleBanned',
  failed: 'auth.googleFailed',
};

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47a5.53 5.53 0 0 1-2.4 3.63v3h3.88c2.27-2.09 3.54-5.17 3.54-8.87Z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.93-2.9l-3.88-3c-1.07.72-2.45 1.15-4.05 1.15-3.12 0-5.76-2.1-6.7-4.93H1.3v3.09A12 12 0 0 0 12 24Z" />
      <path fill="#FBBC05" d="M5.3 14.32a7.2 7.2 0 0 1 0-4.64V6.59H1.3a12 12 0 0 0 0 10.82l4-3.09Z" />
      <path fill="#EA4335" d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.3 6.59l4 3.09c.94-2.83 3.58-4.93 6.7-4.93Z" />
    </svg>
  );
}

/** Logging in, signing up and resetting a password. `onDone` is called once signed in. */
/** @param {{ resetToken?: string | null, onDone?: () => void, onSession: (result: any) => void, heading?: 'h1' | 'h2', showLogo?: boolean, compact?: boolean, next?: string }} props */
export function AuthForm({ resetToken = null, onDone = () => {}, onSession, heading: Heading = 'h2', showLogo = true, compact = false, next = '/' }) {
  const [mode, setMode] = useState('login');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [googleReady, setGoogleReady] = useState(/** @type {boolean | null} */ (null));
  const [title, intro, action] = SCREENS[mode].map((key) => t(key));

  const choose = (nextMode, message = '') => { setMode(nextMode); setError(''); setNote(message); };
  useEffect(() => {
    if (resetToken) choose('reset');
  }, [resetToken]);

  useEffect(() => {
    let active = true;
    authProviders().then((p) => { if (active) setGoogleReady(Boolean(p.google)); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const code = params.get('google_error');
    if (!code) return;
    setError(t(GOOGLE_ERRORS[code] ?? 'auth.googleFailed'));
    params.delete('google_error');
    const rest = params.toString();
    history.replaceState(history.state, '', location.pathname + (rest ? `?${rest}` : '') + location.hash);
  }, []);

  function onGoogle() {
    setError('');
    setNote('');
    if (googleReady === false) {
      setError(t('auth.googleNotConfigured'));
      return;
    }
    startGoogleSignIn(next);
  }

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
        onDone();
      }
      form.reset();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const showSocial = mode === 'login' || mode === 'signup';

  return (
    <>
      {showLogo && <Logo size={44} />}
      {!compact && <Heading id="auth-title">{title}</Heading>}
      {!compact && <p>{intro}</p>}
      {compact && <Heading id="auth-title" className="sr-only">{title}</Heading>}

      {showSocial && (
        <div className="segmented full" role="group" aria-label={t('auth.account')}>
          <button type="button" aria-pressed={mode === 'login'} onClick={() => choose('login')}>{t('nav.logIn')}</button>
          <button type="button" aria-pressed={mode === 'signup'} onClick={() => choose('signup')}>{t('auth.signUp')}</button>
        </div>
      )}

      {showSocial && (
        <>
          <button type="button" className="btn google-btn wide" onClick={onGoogle} disabled={busy}>
            <GoogleMark />
            <span>{t('auth.google')}</span>
          </button>
          <div className="auth-divider" aria-hidden="true"><span>{t('auth.or')}</span></div>
        </>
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
    </>
  );
}
