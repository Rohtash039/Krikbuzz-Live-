import { useEffect } from 'react';
import { Frame } from '../components/Frame.jsx';
import { Avatar } from '../components/ui.jsx';
import { Link } from '../lib/router.jsx';
import { Loaded, Stats, useResource } from '../lib/resource.jsx';

const overs = (balls) => `${Math.floor(balls / 6)}.${balls % 6}`;

export function PlayerPage({ id }) {
  const resource = useResource(`/players/${id}`);
  const name = resource.data?.player.name;
  useEffect(() => { document.title = `${name ?? 'Player'} · Krikbuzz Live`; }, [name]);

  return (
    <Frame subtitle={name} className="page">
      <Loaded resource={resource} missing="Player not found">
        {({ player, batting, bowling, recent }) => (
          <>
            <header className="page-head">
              <h1 className="page-title"><Avatar name={player.name} seed={player.id} size={44} /> {player.name}</h1>
              <Link className="btn btn-sm" to={`/teams/${player.team.id}`}>{player.team.name}</Link>
            </header>
            <section className="page-section" aria-label="Batting">
              <h2>Batting</h2>
              <Stats items={[['Matches', batting.matches], ['Innings', batting.innings], ['Runs', batting.runs],
                ['Highest', batting.highest], ['Average', batting.average], ['Strike rate', batting.strikeRate],
                ['Fours', batting.fours], ['Sixes', batting.sixes]]} />
            </section>
            <section className="page-section" aria-label="Bowling">
              <h2>Bowling</h2>
              <Stats items={[['Overs', overs(bowling.balls)], ['Wickets', bowling.wickets], ['Economy', bowling.economy],
                ['Best', bowling.best && `${bowling.best.wickets}-${bowling.best.runs}`]]} />
            </section>
            <section className="page-section" aria-label="Recent matches">
              <h2>Recent matches</h2>
              {recent.length ? (
                <div className="tablewrap card">
                  <table>
                    <thead><tr><th scope="col">Match</th><th scope="col">Runs</th><th scope="col">Bowling</th></tr></thead>
                    <tbody>
                      {recent.map((m) => (
                        <tr key={m.matchId}>
                          <th scope="row"><Link to={`/matches/${m.matchId}`}>{m.matchName}</Link></th>
                          <td>{m.batted ? `${m.runs}${m.dismissed ? '' : '*'} (${m.balls})` : '—'}</td>
                          <td>{m.ballsBowled ? `${m.wickets}-${m.conceded}` : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <p className="hint card">No finished matches yet.</p>}
            </section>
          </>
        )}
      </Loaded>
    </Frame>
  );
}
