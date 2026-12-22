import { useCallback, useEffect, useState } from 'react';
import { BUCKETS } from '../../../shared/buckets.js';
import { MAX_OVERS, currentInnings } from '../../../shared/scorecard.js';
import { matchApi } from '../api.js';

/** The next three overs that have not started yet, rolling into the next innings or match. */
function upcoming(state) {
  const inn = currentInnings(state);
  let run = state?.run ?? 1;
  let innings = inn?.innings ?? 1;
  let over = inn?.overNumber ?? 0;
  if (state?.complete) [run, innings, over] = [run + 1, 1, 0];
  else if (inn?.complete) [innings, over] = [2, 0];
  return Array.from({ length: 3 }, () => {
    over += 1;
    if (over > MAX_OVERS) {
      over = 1;
      if (innings === 1) innings = 2;
      else [run, innings] = [run + 1, 1];
    }
    return { run, innings, over };
  });
}

const same = (a, b) => a.run === b.run && a.innings === b.innings && a.over === b.over;

export function Predict({ state, leaderboard, session, onLogin }) {
  const [mine, setMine] = useState([]);
  const [error, setError] = useState('');
  const token = session?.token;
  const overs = upcoming(state);

  const reload = useCallback(() => {
    if (!token) return setMine([]);
    matchApi('/predictions', { token }).then((d) => setMine(d.predictions)).catch((e) => setError(e.message));
  }, [token]);

  // Results can change whenever an over finishes.
  const oversDone = currentInnings(state)?.overRunsList.length;
  useEffect(() => { reload(); }, [reload, oversDone, leaderboard]);

  async function choose(target, bucket) {
    if (!token) return onLogin();
    setError('');
    try {
      await matchApi('/predictions', { token, body: { innings: target.innings, over: target.over, bucket } });
    } catch (e) {
      setError(e.message);
    }
    reload();
  }

  return (
    <>
      <section className="card">
        <h3>How many runs in the over?</h3>
        <p className="hint">Locks when the over starts. 10 points for the right range, 3 for the one next to it.</p>
        {error && <p className="error" role="alert">{error}</p>}
        {overs.map((target) => {
          const picked = mine.find((p) => same(p, target));
          const label = `${target.innings === 1 ? '1st' : '2nd'} innings, over ${target.over}`;
          return (
            <fieldset key={`${target.run}-${target.innings}-${target.over}`}>
              <legend>{label}{target.run !== state?.run && state ? ' (next match)' : ''}</legend>
              <div className="buckets">
                {BUCKETS.map((bucket) => (
                  <button key={bucket} type="button" aria-pressed={picked?.bucket === bucket}
                    disabled={Boolean(picked)} onClick={() => choose(target, bucket)}>{bucket}</button>
                ))}
              </div>
            </fieldset>
          );
        })}
        {!token && <p className="hint">Log in to play.</p>}
      </section>

      <section className="card">
        <h3>Leaderboard</h3>
        {leaderboard.length === 0 ? <p className="empty">No scores yet. Be the first on the board.</p> : (
          <table>
            <thead><tr><th scope="col">Fan</th><th scope="col">Exact</th><th scope="col">Points</th></tr></thead>
            <tbody>
              {leaderboard.map((row) => (
                <tr key={row.userId} className={row.userId === session?.user.id ? 'me' : undefined}>
                  <th scope="row">{row.rank}. {row.name}</th><td>{row.exact}</td><td>{row.points}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {mine.length > 0 && (
        <section className="card">
          <h3>Your predictions</h3>
          <ul className="history">
            {mine.slice(0, 10).map((p) => (
              <li key={`${p.run}-${p.innings}-${p.over}`}>
                <span>Inn {p.innings}, over {p.over}: {p.bucket}</span>
                <span>{p.status === 'scored' ? `${p.actual} runs, +${p.points}` : p.status}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
