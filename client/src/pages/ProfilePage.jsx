import { useEffect } from 'react';
import { Settings, User } from 'lucide-react';
import { inningsName } from '../../../shared/scorecard.js';
import { useApp } from '../lib/app.js';
import { Frame } from '../components/Frame.jsx';
import { Avatar, Empty } from '../components/ui.jsx';
import { Link } from '../lib/router.jsx';
import { Loaded, Stats, useResource } from '../lib/resource.jsx';

function Predictions() {
  const resource = useResource('/me/predictions');
  return (
    <Loaded resource={resource} missing="No predictions">
      {({ predictions }) => {
        const scored = predictions.filter((p) => p.status === 'scored');
        return (
          <>
            <Stats items={[['Recent picks', predictions.length], ['Points', scored.reduce((n, p) => n + p.points, 0)],
              ['Exact', scored.filter((p) => p.points === 10).length]]} />
            {predictions.length ? (
              <div className="tablewrap card">
                <table>
                  <thead><tr><th scope="col">Match and over</th><th scope="col">Pick</th><th scope="col">Result</th></tr></thead>
                  <tbody>
                    {predictions.map((p) => (
                      <tr key={`${p.matchId}-${p.run}-${p.innings}-${p.over}`}>
                        <th scope="row">
                          <Link to={`/matches/${p.matchId}`}>{p.matchName}</Link>
                          <small>{inningsName(p.innings)}, over {p.over}</small>
                        </th>
                        <td>{p.bucket}</td>
                        <td>{p.status === 'scored' ? `${p.actual} runs · +${p.points}` : p.status === 'void' ? 'Void' : 'In play'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="hint card">No predictions yet. Pick how many runs the next over will bring.</p>}
          </>
        );
      }}
    </Loaded>
  );
}

export function ProfilePage() {
  const { session, login, openAccount } = useApp();
  useEffect(() => { document.title = 'Your profile · Krikbuzz Live'; }, []);
  const user = session?.user;

  return (
    <Frame subtitle="Your profile" className="page">
      {user ? (
        <>
          <header className="page-head">
            <h1 className="page-title"><Avatar name={user.name} seed={user.id} size={44} /> {user.name}</h1>
            <button type="button" className="btn btn-sm" onClick={openAccount}><Settings size={16} aria-hidden="true" /> Account settings</button>
          </header>
          <Predictions />
        </>
      ) : (
        <Empty Icon={User} title="Log in to see your profile" action={(
          <button type="button" className="btn btn-primary" onClick={login}>Log in</button>
        )}>Your predictions and points are kept there.</Empty>
      )}
    </Frame>
  );
}
