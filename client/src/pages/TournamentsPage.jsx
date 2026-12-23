import { useEffect } from 'react';
import { Frame } from '../components/Frame.jsx';
import { Crest } from '../components/ui.jsx';
import { Link } from '../lib/router.jsx';
import { Loaded, useResource } from '../lib/resource.jsx';
import { MatchCard } from './MatchesPage.jsx';

const title = (t) => (t.season ? `${t.name}, season ${t.season}` : t.name);

export function TournamentsPage() {
  const tournaments = useResource('/tournaments');
  const teams = useResource('/teams');
  useEffect(() => { document.title = 'Tournaments · Krikbuzz Live'; }, []);

  return (
    <Frame subtitle="Tournaments" className="page">
      <header className="page-head"><h1 className="page-title">Tournaments</h1></header>
      <Loaded resource={tournaments} missing="No tournaments">
        {(data) => (data.tournaments.length ? (
          <ul className="rows card">
            {data.tournaments.map((t) => (
              <li key={t.id}><Link to={`/tournaments/${t.id}`}>{title(t)}</Link><span className="hint">{t.played} played</span></li>
            ))}
          </ul>
        ) : <p className="hint card">No matches have finished yet. The table appears after the first one.</p>)}
      </Loaded>
      <section className="page-section" aria-label="Teams">
        <h2>Teams</h2>
        <Loaded resource={teams} missing="No teams">
          {(data) => (
            <ul className="rows card">
              {data.teams.map((t) => (
                <li key={t.id}><Link to={`/teams/${t.id}`}><Crest name={t.name} size={24} /> {t.name}</Link></li>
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
  useEffect(() => { document.title = `${name ?? 'Tournament'} · Krikbuzz Live`; }, [name]);

  return (
    <Frame subtitle={name} className="page">
      <Loaded resource={resource} missing="Tournament not found">
        {({ tournament, table, teams, matches }) => (
          <>
            <header className="page-head"><h1 className="page-title">{title(tournament)}</h1></header>
            <section className="page-section" aria-label="Points table">
              <h2>Points table</h2>
              {table.length ? (
                <div className="tablewrap card">
                  <table>
                    <thead>
                      <tr>{[['Team'], ['P', 'Played'], ['W', 'Won'], ['L', 'Lost'], ['T', 'Tied'], ['NR', 'No result'], ['Pts', 'Points'], ['NRR', 'Net run rate']]
                        .map(([short, long]) => <th scope="col" key={short}><abbr title={long}>{short}</abbr></th>)}</tr>
                    </thead>
                    <tbody>
                      {table.map((r) => (
                        <tr key={r.team}>
                          <th scope="row"><Link to={`/teams/${teams.find((t) => t.name === r.team)?.id}`}>{r.team}</Link></th>
                          <td>{r.played}</td><td>{r.won}</td><td>{r.lost}</td><td>{r.tied}</td><td>{r.noResult}</td>
                          <td className="strong">{r.points}</td><td>{r.netRunRate > 0 ? '+' : ''}{r.netRunRate.toFixed(3)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <p className="hint card">No results yet.</p>}
            </section>
            <section className="page-section" aria-label="Results">
              <h2>Results</h2>
              <div className="cards">{matches.map((m) => <MatchCard key={m.id} match={m} />)}</div>
            </section>
          </>
        )}
      </Loaded>
    </Frame>
  );
}
