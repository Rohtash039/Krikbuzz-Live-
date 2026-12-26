// The shell: picks the page for the address, and holds what all pages share.
import { lazy, Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { canonicalPath, routeFor } from '../../shared/site.js';
import { api, confirmEmail, isReturning, session as sessions, signOut } from './api.js';
import { registerTeams } from './lib/teams.js';
import { AppContext } from './lib/app.js';
import { MatchId } from './lib/match.js';
import { navigate, usePath } from './lib/router.jsx';
import { useEmailLink } from './lib/emailLink.js';
import { t, useLanguage } from './i18n/index.js';
import { useSession, useToasts } from './lib/hooks.js';
import { LazyDialog } from './components/LazyDialog.jsx';
import { Toasts } from './components/ui.jsx';
import { LoadError } from './components/LoadError.jsx';
import { MatchPage } from './pages/MatchPage.jsx';
import { NotFound } from './pages/NotFound.jsx';

// The match page is what most visits are for. Everything else is fetched when it is opened.
const AccountDialog = lazy(() => import('./components/AccountDialog.jsx').then((m) => ({ default: m.AccountDialog })));
const MatchesPage = lazy(() => import('./pages/MatchesPage.jsx').then((m) => ({ default: m.MatchesPage })));
const LoginPage = lazy(() => import('./pages/LoginPage.jsx').then((m) => ({ default: m.LoginPage })));
const TeamPage = lazy(() => import('./pages/TeamPage.jsx').then((m) => ({ default: m.TeamPage })));
const PlayerPage = lazy(() => import('./pages/PlayerPage.jsx').then((m) => ({ default: m.PlayerPage })));
const TournamentsPage = lazy(() => import('./pages/TournamentsPage.jsx').then((m) => ({ default: m.TournamentsPage })));
const TournamentPage = lazy(() => import('./pages/TournamentsPage.jsx').then((m) => ({ default: m.TournamentPage })));
const ProfilePage = lazy(() => import('./pages/ProfilePage.jsx').then((m) => ({ default: m.ProfilePage })));
const LeaguesPage = lazy(() => import('./pages/LeaguesPage.jsx').then((m) => ({ default: m.LeaguesPage })));
const LeaguePage = lazy(() => import('./pages/LeaguesPage.jsx').then((m) => ({ default: m.LeaguePage })));
// Staff pages.
const PrivacyPage = lazy(() => import('./pages/LegalPage.jsx').then((m) => ({ default: m.PrivacyPage })));
const TermsPage = lazy(() => import('./pages/LegalPage.jsx').then((m) => ({ default: m.TermsPage })));
const AdminPage = lazy(() => import('./pages/AdminPage.jsx').then((m) => ({ default: m.AdminPage })));
const ModeratePage = lazy(() => import('./pages/ModeratePage.jsx').then((m) => ({ default: m.ModeratePage })));
const ScorePage = lazy(() => import('./pages/ScorePage.jsx').then((m) => ({ default: m.ScorePage })));

const PAGES = {
  match: MatchPage, matches: MatchesPage, team: TeamPage, player: PlayerPage, tournaments: TournamentsPage,
  tournament: TournamentPage, privacy: PrivacyPage, terms: TermsPage, profile: ProfilePage, leagues: LeaguesPage, league: LeaguePage, admin: AdminPage, score: ScorePage, moderate: ModeratePage, login: LoginPage,
};

// Pages that are about the person signed in, and pages that never send anyone to log in.
const PRIVATE = new Set(['profile', 'leagues', 'league', 'admin', 'score', 'moderate']);
const OPEN_TO_ALL = new Set(['login', 'privacy', 'terms']);

const skeleton = () => <div className="page skeleton" role="status" aria-label={t('common.loading')}><div className="bone" /></div>;

export function App() {
  const path = usePath();
  const route = routeFor(path);
  const session = useSession();
  const [toasts, notify] = useToasts();
  const [accountOpen, setAccountOpen] = useState(false);
  const link = useEmailLink();
  const status = useSyncExternalStore(sessions.subscribe, sessions.status);
  const before = useRef(status);
  const exempt = Boolean(link) || OPEN_TO_ALL.has(route.page); // an emailed link must be able to work
  const isPrivate = PRIVATE.has(route.page);
  useLanguage(); // every page is drawn again in the chosen language
  const [, setTeams] = useState(0);

  // Colours of teams beyond the built-in six; re-fetched as pages change, so new ones appear.
  useEffect(() => {
    api('/teams').then(({ teams }) => {
      registerTeams(teams);
      setTeams(teams.length);
    }).catch(() => {});
  }, [path]);

  useEffect(() => {
    if (link?.kind === 'reset') navigate('/login', { replace: true, state: { resetToken: link.token } });
    if (link?.kind === 'verify') {
      confirmEmail(link.token).then(() => notify(t('toast.confirmed'), 'good'), (e) => notify(e.message, 'bad'));
    }
  }, [link, notify]);

  // To the login page: for a protected page without a session, when a session ends, and when
  // somebody who signed in here before opens the site without one.
  useEffect(() => {
    const was = before.current;
    before.current = status;
    if (status === 'checking') return;
    const ended = status === 'out' && (was === 'in' || ((was === 'checking' || was === 'offline') && isReturning()));
    if (exempt || !(ended || (isPrivate && status !== 'in'))) return;
    setAccountOpen(false);
    navigate('/login', { replace: true, state: { next: path } });
  }, [status, path, exempt, isPrivate]);

  // Nothing is drawn that the answer about the session could take away again.
  const holdBack = !exempt && (isPrivate ? status !== 'in' : status === 'checking' && isReturning());

  // The server wrote this for the first page; keep it right as the address changes.
  useEffect(() => {
    const target = canonicalPath(path);
    let tag = /** @type {HTMLLinkElement | null} */ (document.querySelector('link[rel=canonical]'));
    if (!target) return tag?.remove();
    if (!tag) {
      tag = Object.assign(document.createElement('link'), { rel: 'canonical' });
      document.head.append(tag);
    }
    tag.href = location.origin + target;
  }, [path]);

  const app = useMemo(() => ({
    session,
    notify,
    // Always use the full /login page (no old popup modal).
    login: () => (route.page === 'login'
      ? document.querySelector('main input')?.['focus']()
      : navigate('/login', { state: { next: path } })),
    openAccount: () => setAccountOpen(true),
    logout: (options) => signOut(options).catch((e) => notify(e.message, 'bad')),
  }), [session, notify, route.page, path]);

  const Page = PAGES[route.page] ?? NotFound;

  return (
    <AppContext.Provider value={app}>
      <MatchId.Provider value={route.page === 'match' ? route.id : 'demo'}>
        {/* A new key starts a page afresh, so nothing of one match shows on another. */}
        <LoadError key={path}>
          {holdBack ? skeleton() : (
            <Suspense fallback={skeleton()}>
              <Page key={`${route.page}/${route.id ?? ''}`} id={route.id} />
            </Suspense>
          )}
        </LoadError>
      </MatchId.Provider>
      <Toasts toasts={toasts} />
      <LazyDialog open={accountOpen} onFail={(message) => notify(message, 'bad')}>
        <AccountDialog open={accountOpen} session={session} onClose={() => setAccountOpen(false)} notify={notify} />
      </LazyDialog>
    </AppContext.Provider>
  );
}
