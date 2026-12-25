import { useEffect } from 'react';
import { Frame } from '../components/Frame.jsx';
import { Avatar } from '../components/ui.jsx';
import { Link } from '../lib/router.jsx';
import { Loaded, Stats, useResource } from '../lib/resource.jsx';
import { t } from '../i18n/index.js';
import { pageTitle } from '../lib/title.js';

const overs = (balls) => `${Math.floor(balls / 6)}.${balls % 6}`;

export function PlayerPage({ id }) {
  const resource = useResource(`/players/${id}`);
  const name = resource.data?.player.name;
  useEffect(() => { document.title = pageTitle(name ?? t('player.title')); }, [name]);

  return (
    <Frame subtitle={name && <span translate="no">{name}</span>} className="page">
      <Loaded resource={resource} missing={t('player.missing')}>
        {({ player, batting, bowling, recent }) => (
          <>
            <header className="page-head">
              <h1 className="page-title" translate="no"><Avatar name={player.name} seed={player.id} size={44} /> {player.name}</h1>
              <Link translate="no" className="btn btn-sm" to={`/teams/${player.team.id}`}>{player.team.name}</Link>
            </header>
            <section className="page-section" aria-label={t('player.batting')}>
              <h2>{t('player.batting')}</h2>
              <Stats items={[['matches', batting.matches], ['innings', batting.innings], ['runs', batting.runs],
                ['highest', batting.highest], ['average', batting.average], ['strikeRate', batting.strikeRate],
                ['fours', batting.fours], ['sixes', batting.sixes]].map(([key, value]) => [t(`player.${key}`), value])} />
            </section>
            <section className="page-section" aria-label={t('player.bowling')}>
              <h2>{t('player.bowling')}</h2>
              <Stats items={[['overs', overs(bowling.balls)], ['wickets', bowling.wickets], ['economy', bowling.economy],
                ['best', bowling.best && `${bowling.best.wickets}-${bowling.best.runs}`]].map(([key, value]) => [t(`player.${key}`), value])} />
            </section>
            <section className="page-section" aria-label={t('team.recent')}>
              <h2>{t('team.recent')}</h2>
              {recent.length ? (
                <div className="tablewrap card">
                  <table>
                    <thead><tr><th scope="col">{t('player.match')}</th><th scope="col">{t('player.runs')}</th><th scope="col">{t('player.bowling')}</th></tr></thead>
                    <tbody>
                      {recent.map((m) => (
                        <tr key={m.matchId}>
                          <th scope="row" translate="no"><Link to={`/matches/${m.matchId}`}>{m.matchName}</Link></th>
                          <td>{m.batted ? `${m.runs}${m.dismissed ? '' : '*'} (${m.balls})` : '—'}</td>
                          <td>{m.ballsBowled ? `${m.wickets}-${m.conceded}` : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <p className="hint card">{t('team.none')}</p>}
            </section>
          </>
        )}
      </Loaded>
    </Frame>
  );
}
