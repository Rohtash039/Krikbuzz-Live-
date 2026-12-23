import { useEffect } from 'react';
import { Frame } from '../components/Frame.jsx';
import { Crest } from '../components/ui.jsx';
import { Link } from '../lib/router.jsx';
import { Loaded, Stats, useResource } from '../lib/resource.jsx';
import { MatchCard } from './MatchesPage.jsx';

export function TeamPage({ id }) {
  const resource = useResource(`/teams/${id}`);
  const name = resource.data?.team.name;
  useEffect(() => { document.title = `${name ?? 'Team'} · Krikbuzz Live`; }, [name]);

  return (
    <Frame subtitle={name} className="page">
      <Loaded resource={resource} missing="Team not found">
        {({ team, players, record, matches }) => (
          <>
            <header className="page-head">
              <h1 className="page-title"><Crest name={team.name} size={44} /> {team.name}</h1>
            </header>
            <Stats items={[['Played', record.played], ['Won', record.won], ['Lost', record.lost], ['Tied', record.tied]]} />
            <section className="page-section" aria-label="Squad">
              <h2>Squad</h2>
              <ul className="rows card">
                {players.map((p) => <li key={p.id}><Link to={`/players/${p.id}`}>{p.name}</Link></li>)}
              </ul>
            </section>
            <section className="page-section" aria-label="Recent matches">
              <h2>Recent matches</h2>
              {matches.length
                ? <div className="cards">{matches.map((m) => <MatchCard key={m.id} match={m} />)}</div>
                : <p className="hint card">No finished matches yet.</p>}
            </section>
          </>
        )}
      </Loaded>
    </Frame>
  );
}
