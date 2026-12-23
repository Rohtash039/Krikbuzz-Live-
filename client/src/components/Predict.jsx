import { Check, Lock, Target, Trophy } from 'lucide-react';
import { BUCKETS } from '../../../shared/buckets.js';
import { MAX_OVERS, currentInnings, inningsName, openOver } from '../../../shared/scorecard.js';
import { ballsToNextOver } from '../lib/cricket.js';
import { Avatar, Empty } from './ui.jsx';

/** The next three overs that have not started yet, rolling into the next innings or match. */
function upcoming(state, repeats) {
  const next = openOver(state, repeats);
  const list = next ? [next] : [];
  while (list.length && list.length < 3) {
    const { run, innings, over } = list.at(-1);
    if (innings > 2) break; // only what a tie has already called for
    const overs = state?.innings[innings - 1]?.maxOvers ?? state?.maxOvers ?? MAX_OVERS;
    if (over < overs) list.push({ run, innings, over: over + 1 });
    else if (innings === 1) list.push({ run, innings: 2, over: 1 });
    else if (repeats) list.push({ run: run + 1, innings: 1, over: 1 });
    else break;
  }
  return list;
}

const same = (a, b) => a.run === b.run && a.innings === b.innings && a.over === b.over;
const BUCKET_NAMES = { '0-5': 'Tight', '6-10': 'Steady', '11+': 'Big over' };

function Picker({ target, picked, onPick, small }) {
  return (
    <div className={`buckets${small ? ' buckets-sm' : ''}`}>
      {BUCKETS.map((bucket) => (
        <button key={bucket} type="button" aria-pressed={picked?.bucket === bucket} disabled={Boolean(picked)}
          onClick={() => onPick(target, bucket)}>
          <strong>{bucket}</strong>
          {!small && <span>{picked?.bucket === bucket ? <><Check size={13} aria-hidden="true" /> Locked in</> : BUCKET_NAMES[bucket]}</span>}
        </button>
      ))}
    </div>
  );
}

function Result({ p }) {
  if (p.status === 'pending') return <span className="tag">In play</span>;
  if (p.status === 'void') return <span className="tag">Void</span>;
  const tone = p.points === 10 ? 'good' : p.points === 3 ? 'near' : 'miss';
  return <span className={`tag tag-${tone}`}>{p.actual} runs · +{p.points}</span>;
}

export function Predict({ state, repeats, leaderboard, session, onLogin, predictions }) {
  const { mine, error, predict } = predictions;
  const inn = currentInnings(state);
  const [next, ...later] = upcoming(state, repeats);
  const picked = (t) => mine.find((p) => same(p, t));
  const inPlay = inn && !inn.complete ? picked({ run: state.run, innings: inn.innings, over: inn.overNumber }) : null;
  const me = leaderboard.find((r) => r.userId === session?.user.id);
  const balls = next && inn && !inn.complete && next.innings === inn.innings ? ballsToNextOver(inn) : null;
  const choose = (target, bucket) => (session ? predict(target, bucket) : onLogin());
  const title = (t) => `${t.run !== state?.run ? 'Next match · ' : ''}${inningsName(t.innings)} · Over ${t.over}`;

  return (
    <div className="predict">
      {session && (
        <dl className="mystats">
          <div><dt>Rank</dt><dd>{me ? `#${me.rank}` : '—'}</dd></div>
          <div><dt>Points</dt><dd>{me?.points ?? 0}</dd></div>
          <div><dt>Exact picks</dt><dd>{me?.exact ?? 0}</dd></div>
        </dl>
      )}

      {inPlay && (
        <p className="inplay">
          <span className="pulse" aria-hidden="true" />
          Over {inPlay.over}: you picked <strong>{inPlay.bucket}</strong>
          <span>{inn.overRuns} runs so far</span>
        </p>
      )}

      <section className="card nextover">
        <header>
          <div>
            <h3>How many runs?</h3>
            <p>{title(next)}</p>
          </div>
          <span className="lockin">
            <Lock size={13} aria-hidden="true" />
            {balls === null ? 'Locks at the first ball'
              : balls > 0 ? `Locks in ${balls} ball${balls === 1 ? '' : 's'}` : 'Locks on the next ball'}
          </span>
        </header>
        <Picker target={next} picked={picked(next)} onPick={choose} />
        {error && <p className="error" role="alert">{error}</p>}
        <p className="hint">10 points for the right range, 3 for the one beside it. Locks when the over starts.</p>
        {!session && <button type="button" className="btn btn-primary wide" onClick={onLogin}>Log in to play</button>}
      </section>

      <section className="card">
        <h3>Plan ahead</h3>
        {later.map((t) => (
          <fieldset key={`${t.run}-${t.innings}-${t.over}`}>
            <legend>{title(t)}</legend>
            <Picker target={t} picked={picked(t)} onPick={choose} small />
          </fieldset>
        ))}
      </section>

      <section className="card">
        <h3>Leaderboard</h3>
        {leaderboard.length === 0 ? (
          <Empty Icon={Trophy} title="No scores yet">Call an over right and take the top spot.</Empty>
        ) : (
          <>
            <ol className="podium">
              {leaderboard.slice(0, 3).map((row) => (
                <li key={row.userId} className={`place-${row.rank}`}>
                  <Avatar name={row.name} seed={row.userId} size={row.rank === 1 ? 52 : 40} />
                  <span>{row.name}</span>
                  <strong>{row.points}</strong>
                  <i>{row.rank}</i>
                </li>
              ))}
            </ol>
            {leaderboard.length > 3 && (
              <ol className="ranks" start={4}>
                {leaderboard.slice(3, 10).map((row) => (
                  <li key={row.userId} className={row.userId === session?.user.id ? 'me' : undefined}>
                    <span className="n">{row.rank}</span>
                    <Avatar name={row.name} seed={row.userId} size={26} />
                    <span className="name">{row.name}</span>
                    <strong>{row.points}</strong>
                  </li>
                ))}
              </ol>
            )}
          </>
        )}
      </section>

      {mine.length > 0 && (
        <section className="card">
          <h3><Target size={16} aria-hidden="true" /> Your picks</h3>
          <ul className="history">
            {mine.slice(0, 10).map((p) => (
              <li key={`${p.run}-${p.innings}-${p.over}`}>
                <span>{p.innings > 2 ? 'Super Over' : `Inn ${p.innings}, over ${p.over}`}</span>
                <strong>{p.bucket}</strong>
                <Result p={p} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
