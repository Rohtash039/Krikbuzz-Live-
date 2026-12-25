import { useEffect } from 'react';
import { Frame } from '../components/Frame.jsx';
import { Crest } from '../components/ui.jsx';
import { Link } from '../lib/router.jsx';
import { Loaded, useResource } from '../lib/resource.jsx';
import { MatchCard } from './MatchesPage.jsx';
import { t } from '../i18n/index.js';
import { pageTitle } from '../lib/title.js';

const title = (x) => (x.season ? t('tour.season', { name: x.name, number: x.season }) : x.name);

export function TournamentsPage() {
  const tournaments = useResource('/tournaments');
  const teams = useResource('/teams');
  useEffect(() => { document.title = pageTitle(t('tour.title')); });

  return (
    <Frame subtitle={t('tour.title')} className="page">
      <header className="page-head"><h1 className="page-title">{t('tour.title')}</h1></header>
      <Loaded resource={tournaments} missing={t('tour.none')}>
        {(data) => (data.tournaments.length ? (
          <ul className="rows card">
            {data.tournaments.map((x) => (
              <li key={x.id}><Link to={`/tournaments/${x.id}`}>{title(x)}</Link><span className="hint">{t('tour.played', { count: x.played })}</span></li>
            ))}
          </ul>
        ) : <p className="hint card">{t('tour.empty')}</p>)}
      </Loaded>
      <section className="page-section" aria-label={t('tour.teams')}>
        <h2>{t('tour.teams')}</h2>
        <Loaded resource={teams} missing={t('tour.noTeams')}>
          {(data) => (
            <ul className="rows card" translate="no">
              {data.teams.map((x) => (
                <li key={x.id}><Link to={`/teams/${x.id}`}><Crest name={x.name} size={24} /> {x.name}</Link></li>
              ))}
            </ul>
          )}
        </Loaded>
      </section>
    </Frame>
  );
}

export function TournamentPage({ id }) {
  const resource = useResource(`/tournaments/${id}`);
  const name = resource.data && title(resource.data.tournament);
  useEffect(() => { document.title = pageTitle(name ?? t('tour.one')); }, [name]);

  return (
    <Frame subtitle={name} className="page">
      <Loaded resource={resource} missing={t('tour.missing')}>
        {({ tournament, table, teams, matches }) => (
          <>
            <header className="page-head"><h1 className="page-title">{title(tournament)}</h1></header>
            <section className="page-section" aria-label={t('tour.table')}>
              <h2>{t('tour.table')}</h2>
              {table.length ? (
                <div className="tablewrap card">
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">{t('tour.team')}</th>
                        {['p', 'w', 'l', 't', 'nr', 'pts', 'nrr'].map((k) => (
                          <th scope="col" key={k}><abbr title={t(`tour.${k}l`)}>{t(`tour.${k}`)}</abbr></th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {table.map((r) => (
                        <tr key={r.team}>
                          <th scope="row" translate="no"><Link to={`/teams/${teams.find((x) => x.name === r.team)?.id}`}>{r.team}</Link></th>
                          <td>{r.played}</td><td>{r.won}</td><td>{r.lost}</td><td>{r.tied}</td><td>{r.noResult}</td>
                          <td className="strong">{r.points}</td><td>{r.netRunRate > 0 ? '+' : ''}{r.netRunRate.toFixed(3)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <p className="hint card">{t('tour.noResults')}</p>}
            </section>
            <section className="page-section" aria-label={t('tour.results')}>
              <h2>{t('tour.results')}</h2>
              <div className="cards">{matches.map((m) => <MatchCard key={m.id} match={m} />)}</div>
            </section>
          </>
        )}
      </Loaded>
    </Frame>
  );
}
