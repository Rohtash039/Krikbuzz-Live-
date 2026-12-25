import { useEffect } from 'react';
import { Settings, User } from 'lucide-react';
import { t } from '../i18n/index.js';
import { inningsName } from '../i18n/cricket.js';
import { useApp } from '../lib/app.js';
import { Frame } from '../components/Frame.jsx';
import { Avatar, Empty } from '../components/ui.jsx';
import { Link } from '../lib/router.jsx';
import { Loaded, Stats, useResource } from '../lib/resource.jsx';

function Predictions() {
  const resource = useResource('/me/predictions');
  return (
    <Loaded resource={resource} missing={t('profile.none')}>
      {({ predictions }) => {
        const scored = predictions.filter((p) => p.status === 'scored');
        return (
          <>
            <Stats items={[[t('profile.recent'), predictions.length], [t('profile.points'), scored.reduce((n, p) => n + p.points, 0)],
              [t('profile.exact'), scored.filter((p) => p.points === 10).length]]} />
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
          </>
        );
      }}
    </Loaded>
  );
}

export function ProfilePage() {
  const { session, login, openAccount } = useApp();
  useEffect(() => { document.title = `${t('profile.title')} · Krikbuzz Live`; });
  const user = session?.user;

  return (
    <Frame subtitle={t('profile.title')} className="page">
      {user ? (
        <>
          <header className="page-head">
            <h1 className="page-title" translate="no"><Avatar name={user.name} seed={user.id} size={44} /> {user.name}</h1>
            <button type="button" className="btn btn-sm" onClick={openAccount}><Settings size={16} aria-hidden="true" /> {t('nav.settings')}</button>
          </header>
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
