import { useEffect } from 'react';
import { Award, Settings, User, Users } from 'lucide-react';
import { t } from '../i18n/index.js';
import { inningsName } from '../i18n/cricket.js';
import { useApp } from '../lib/app.js';
import { Frame } from '../components/Frame.jsx';
import { Avatar, Empty } from '../components/ui.jsx';
import { Link } from '../lib/router.jsx';
import { Loaded, Stats, useResource } from '../lib/resource.jsx';
import { pageTitle } from '../lib/title.js';

/** Streaks, accuracy and badges, worked out by the server from scored picks. */
function Record() {
  const resource = useResource('/me/stats');
  return (
    <Loaded resource={resource} missing={t('profile.none')}>
      {({ stats, badges }) => (
        <>
          <Stats items={[[t('stats.points'), stats.points], [t('stats.scored'), stats.scored],
            [t('stats.accuracy'), `${stats.accuracy}%`], [t('stats.streak'), stats.streak], [t('stats.best'), stats.bestStreak]]} />
          <p className="hint">{t('stats.streakNote')}</p>
          <section className="page-section" aria-label={t('badge.title')}>
            <h2>{t('badge.title')}</h2>
            <ul className="badges">
              {badges.map((id) => {
                const earned = stats.badges.includes(id);
                return (
                  <li key={id} className={earned ? 'earned' : undefined}>
                    <Award size={20} aria-hidden="true" />
                    <span>{t(`badge.${id}`)}<small>{t(earned ? 'badge.earned' : 'badge.locked')}</small></span>
                  </li>
                );
              })}
            </ul>
          </section>
        </>
      )}
    </Loaded>
  );
}

function Predictions() {
  const resource = useResource('/me/predictions');
  return (
    <Loaded resource={resource} missing={t('profile.none')}>
      {({ predictions }) => (
          <section className="page-section" aria-label={t('profile.recent')}>
            <h2>{t('profile.recent')}</h2>
            {predictions.length ? (
              <div className="tablewrap card">
                <table>
                  <thead><tr><th scope="col">{t('profile.matchOver')}</th><th scope="col">{t('profile.pick')}</th><th scope="col">{t('profile.result')}</th></tr></thead>
                  <tbody>
                    {predictions.map((p) => (
                      <tr key={`${p.matchId}-${p.run}-${p.innings}-${p.over}`}>
                        <th scope="row">
                          <Link translate="no" to={`/matches/${p.matchId}`}>{p.matchName}</Link>
                          <small>{t('profile.inOver', { innings: inningsName(p.innings), over: p.over })}</small>
                        </th>
                        <td>{p.bucket}</td>
                        <td>{p.status === 'scored' ? t('predict.result', { runs: p.actual, points: p.points }) : t(p.status === 'void' ? 'predict.void' : 'predict.inPlay')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="hint card">{t('profile.none')}</p>}
          </section>
      )}
    </Loaded>
  );
}

export function ProfilePage() {
  const { session, login, openAccount } = useApp();
  useEffect(() => { document.title = pageTitle(t('profile.title')); });
  const user = session?.user;

  return (
    <Frame subtitle={t('profile.title')} className="page">
      {user ? (
        <>
          <header className="page-head">
            <h1 className="page-title" translate="no"><Avatar name={user.name} seed={user.id} size={44} /> {user.name}</h1>
            <button type="button" className="btn btn-sm" onClick={openAccount}><Settings size={16} aria-hidden="true" /> {t('nav.settings')}</button>
          </header>
          <Link className="btn wide" to="/leagues"><Users size={16} aria-hidden="true" /> {t('league.title')}</Link>
          <Record />
          <Predictions />
        </>
      ) : (
        <Empty Icon={User} title={t('profile.logInTitle')} action={(
          <button type="button" className="btn btn-primary" onClick={login}>{t('nav.logIn')}</button>
        )}>{t('profile.logInNote')}</Empty>
      )}
    </Frame>
  );
}
