import { useEffect, useState } from 'react';
import { Check, Lock, Target, Trophy, Users } from 'lucide-react';
import { BUCKETS } from '../../../shared/buckets.js';
import { MAX_OVERS, currentInnings, openOver } from '../../../shared/scorecard.js';
import { rich, t } from '../i18n/index.js';
import { inningsName } from '../i18n/cricket.js';
import { ballsToNextOver } from '../lib/cricket.js';
import { useMatchApi } from '../lib/match.js';
import { Link } from '../lib/router.jsx';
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
const BUCKET_NAMES = { '0-5': 'predict.tight', '6-10': 'predict.steady', '11+': 'predict.big' };

function Picker({ target, picked, onPick, small = false }) {
  return (
    <div className={`buckets${small ? ' buckets-sm' : ''}`}>
      {BUCKETS.map((bucket) => (
        <button key={bucket} type="button" aria-pressed={picked?.bucket === bucket} disabled={Boolean(picked)}
          onClick={() => onPick(target, bucket)}>
          <strong>{bucket}</strong>
          {!small && <span>{picked?.bucket === bucket ? <><Check size={13} aria-hidden="true" /> {t('predict.lockedIn')}</> : t(BUCKET_NAMES[bucket])}</span>}
        </button>
      ))}
    </div>
  );
}

function Result({ p }) {
  if (p.status === 'pending') return <span className="tag">{t('predict.inPlay')}</span>;
  if (p.status === 'void') return <span className="tag">{t('predict.void')}</span>;
  const tone = p.points === 10 ? 'good' : p.points === 3 ? 'near' : 'miss';
  return <span className={`tag tag-${tone}`}>{t('predict.result', { runs: p.actual, points: p.points })}</span>;
}

const PERIODS = ['match', 'week', 'all'];

/**
 * The board chosen. All time arrives live over the socket; the others are asked for, and again
 * whenever an over has been scored.
 */
function useBoard(live, repeats, run) {
  const matchApi = useMatchApi();
  const [period, setPeriod] = useState('all');
  const [other, setOther] = useState(null);
  useEffect(() => {
    if (period === 'all') return undefined;
    let closed = false;
    matchApi(`/leaderboard?period=${period}`).then(
      ({ leaderboard }) => !closed && setOther({ period, rows: leaderboard }), () => {});
    return () => { closed = true; };
  }, [period, live, run, matchApi]);
  const rows = period === 'all' ? live : other?.period === period ? other.rows : [];
  // A one-off match has only the one board.
  return { period, setPeriod, rows, choices: repeats === false ? [] : PERIODS };
}

export function Predict({ state, repeats, leaderboard: live, session, onLogin, predictions }) {
  const { period, setPeriod, rows: leaderboard, choices } = useBoard(live, repeats, state?.run);
  const { mine, error, predict } = predictions;
  const inn = currentInnings(state);
  const [next, ...later] = upcoming(state, repeats);
  const picked = (t) => mine.find((p) => same(p, t));
  const inPlay = inn && !inn.complete ? picked({ run: state.run, innings: inn.innings, over: inn.overNumber }) : null;
  const me = leaderboard.find((r) => r.userId === session?.user.id);
  const balls = next && inn && !inn.complete && next.innings === inn.innings ? ballsToNextOver(inn) : null;
  const choose = (target, bucket) => (session ? predict(target, bucket) : onLogin());
  const title = (at) => {
    const text = t('predict.title', { innings: inningsName(at.innings), over: at.over });
    return at.run !== state?.run ? t('predict.nextMatch', { title: text }) : text;
  };

  return (
    <div className="predict">
      {session && (
        <dl className="mystats">
          <div><dt>{t('predict.rank')}</dt><dd>{me ? `#${me.rank}` : '—'}</dd></div>
          <div><dt>{t('predict.points')}</dt><dd>{me?.points ?? 0}</dd></div>
          <div><dt>{t('predict.exact')}</dt><dd>{me?.exact ?? 0}</dd></div>
        </dl>
      )}

      {inPlay && (
        <p className="inplay">
          <span className="pulse" aria-hidden="true" />
          {rich('predict.youPicked', { over: inPlay.over, bucket: inPlay.bucket })}
          <span>{t('predict.soFar', { runs: inn.overRuns })}</span>
        </p>
      )}

      <section className="card nextover">
        <header>
          <div>
            <h3>{t('predict.howMany')}</h3>
            <p>{title(next)}</p>
          </div>
          <span className="lockin">
            <Lock size={13} aria-hidden="true" />
            {balls === null ? t('predict.locksFirst')
              : balls > 0 ? t('predict.locksIn', { count: balls }) : t('predict.locksNext')}
          </span>
        </header>
        <Picker target={next} picked={picked(next)} onPick={choose} />
        {error && <p className="error" role="alert">{error}</p>}
        <p className="hint">{t('predict.hint')}</p>
        {!session && <button type="button" className="btn btn-primary wide" onClick={onLogin}>{t('predict.logIn')}</button>}
      </section>

      <section className="card">
        <h3>{t('predict.ahead')}</h3>
        {later.map((at) => (
          <fieldset key={`${at.run}-${at.innings}-${at.over}`}>
            <legend>{title(at)}</legend>
            <Picker target={at} picked={picked(at)} onPick={choose} small />
          </fieldset>
        ))}
      </section>

      <section className="card">
        <h3>{t('predict.board')}</h3>
        {choices.length > 0 && (
          <div className="segmented full boards" role="group" aria-label={t('board.period')}>
            {choices.map((choice) => (
              <button key={choice} type="button" aria-pressed={period === choice} onClick={() => setPeriod(choice)}>
                {t(`board.${choice}`)}
              </button>
            ))}
          </div>
        )}
        {choices.length > 0 && period !== 'match' && <p className="hint">{t('board.capNote')}</p>}
        {leaderboard.length === 0 ? (
          <Empty Icon={Trophy} title={t('predict.noScores')}>{t('predict.noScoresNote')}</Empty>
        ) : (
          <>
            <ol className="podium">
              {leaderboard.slice(0, 3).map((row) => (
                <li key={row.userId} className={`place-${row.rank}`}>
                  <Avatar name={row.name} seed={row.userId} size={row.rank === 1 ? 52 : 40} />
                  <span translate="no">{row.name}</span>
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
                    <span className="name" translate="no">{row.name}</span>
                    <strong>{row.points}</strong>
                  </li>
                ))}
              </ol>
            )}
          </>
        )}
      </section>

      <Link className="btn wide" to="/leagues"><Users size={16} aria-hidden="true" /> {t('league.title')}</Link>

      {mine.length > 0 && (
        <section className="card">
          <h3><Target size={16} aria-hidden="true" /> {t('predict.yours')}</h3>
          <ul className="history">
            {mine.slice(0, 10).map((p) => (
              <li key={`${p.run}-${p.innings}-${p.over}`}>
                <span>{p.innings > 2 ? inningsName(p.innings) : t('predict.inningsShort', { innings: p.innings, over: p.over })}</span>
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
