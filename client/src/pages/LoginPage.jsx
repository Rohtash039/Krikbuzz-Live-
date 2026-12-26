// Compact centered split-card login and signup page.
import { useEffect } from 'react';
import { Check } from 'lucide-react';
import { AuthForm } from '../components/AuthDialog.jsx';
import { Frame } from '../components/Frame.jsx';
import { Logo } from '../components/Header.jsx';
import { useApp } from '../lib/app.js';
import { navigate } from '../lib/router.jsx';
import { t } from '../i18n/index.js';
import { BRAND } from '../../../shared/brand.js';

const FEATURES = ['login.feature1', 'login.feature2', 'login.feature3', 'login.feature4'];

export function LoginPage() {
  const { session, notify } = useApp();
  const next = history.state?.next ?? '/';
  const resetToken = history.state?.resetToken ?? null;

  // Signed in, here or in another tab: back to the page that asked.
  useEffect(() => {
    if (session) navigate(next, { replace: true });
  }, [session, next]);

  return (
    <Frame className="login-page">
      <section className="login-modal" aria-label={t('auth.account')}>
        <div className="login-visual">
          <div className="login-brand">
            <Logo size={32} />
            <span translate="no">
              {BRAND.name} <em>Live</em>
            </span>
          </div>

          <h1 className="login-title">{t('login.cardTitle')}</h1>
          <p className="login-copy">{t('login.cardSubtitle')}</p>

          <ul className="login-features">
            {FEATURES.map((key) => (
              <li key={key}>
                <Check size={15} strokeWidth={2.8} aria-hidden="true" />
                <span>{t(key)}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="login-form-pane dialog-body">
          <AuthForm
            heading="h2"
            showLogo={false}
            compact
            next={next}
            resetToken={resetToken}
            onSession={(s) => notify(t('toast.welcome', { name: s.user.name }), 'good')}
          />
        </div>
      </section>
    </Frame>
  );
}
