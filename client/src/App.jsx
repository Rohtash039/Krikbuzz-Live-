// The shell: picks the page for the address, and holds what all pages share.
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { canonicalPath, routeFor } from '../../shared/site.js';
import { api, confirmEmail, signOut } from './api.js';
import { registerTeams } from './lib/teams.js';
import { AppContext } from './lib/app.js';
import { MatchId } from './lib/match.js';
import { usePath } from './lib/router.jsx';
import { useEmailLink } from './lib/emailLink.js';
import { t, useLanguage } from './i18n/index.js';
import { useSession, useToasts } from './lib/hooks.js';
import { LazyDialog } from './components/LazyDialog.jsx';
import { Toasts } from './components/ui.jsx';
import { LoadError } from './components/LoadError.jsx';
import { MatchPage } from './pages/MatchPage.jsx';
import { NotFound } from './pages/NotFound.jsx';

// The match page is what most visits are for. Everything else is fetched when it is opened.
const AuthDialog = lazy(() => import('./components/AuthDialog.jsx').then((m) => ({ default: m.AuthDialog })));
const AccountDialog = lazy(() => import('./components/AccountDialog.jsx').then((m) => ({ default: m.AccountDialog })));
const MatchesPage = lazy(() => import('./pages/MatchesPage.jsx').then((m) => ({ default: m.MatchesPage })));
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
  tournament: TournamentPage, privacy: PrivacyPage, terms: TermsPage, profile: ProfilePage, leagues: LeaguesPage, league: LeaguePage, admin: AdminPage, score: ScorePage, moderate: ModeratePage,
};

export function App() {
  const path = usePath();
  const route = routeFor(path);
  const session = useSession();
  const [toasts, notify] = useToasts();
  const [authOpen, setAuthOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const link = useEmailLink();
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
    if (link?.kind === 'reset') setAuthOpen(true);
    if (link?.kind === 'verify') {
      confirmEmail(link.token).then(() => notify(t('toast.confirmed'), 'good'), (e) => notify(e.message, 'bad'));
    }
  }, [link, notify]);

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
    login: () => setAuthOpen(true),
    openAccount: () => setAccountOpen(true),
    logout: (options) => signOut(options).catch((e) => notify(e.message, 'bad')),
  }), [session, notify]);

  const Page = PAGES[route.page] ?? NotFound;

  return (
    <AppContext.Provider value={app}>
      <MatchId.Provider value={route.page === 'match' ? route.id : 'demo'}>
        {/* A new key starts a page afresh, so nothing of one match shows on another. */}
        <LoadError key={path}>
          <Suspense fallback={<div className="page skeleton" role="status" aria-label={t('common.loading')}><div className="bone" /></div>}>
            <Page key={`${route.page}/${route.id ?? ''}`} id={route.id} />
          </Suspense>
        </LoadError>
      </MatchId.Provider>
      <Toasts toasts={toasts} />
      <LazyDialog open={authOpen} onFail={(message) => notify(message, 'bad')}>
        <AuthDialog open={authOpen} resetToken={link?.kind === 'reset' ? link.token : null} onClose={() => setAuthOpen(false)}
          onSession={(s) => notify(t('toast.welcome', { name: s.user.name }), 'good')} />
      </LazyDialog>
      <LazyDialog open={accountOpen} onFail={(message) => notify(message, 'bad')}>
        <AccountDialog open={accountOpen} session={session} onClose={() => setAccountOpen(false)} notify={notify} />
      </LazyDialog>
    </AppContext.Provider>
  );
}
