// Who called a finished match best. Nothing is shown if nobody predicted it.
import { useEffect, useState } from 'react';
import { useMatchApi } from '../lib/match.js';
import { t } from '../i18n/index.js';

export function FinishedBoard() {
  const matchApi = useMatchApi();
  const [rows, setRows] = useState([]);
  useEffect(() => {
    matchApi('/leaderboard?period=match').then((body) => setRows(body.leaderboard), () => {});
  }, [matchApi]);
  if (!rows.length) return null;
  return (
    <section className="card" aria-label={t('predict.board')}>
      <h3>{t('predict.board')}</h3>
      <ol className="ranks">
        {rows.slice(0, 10).map((row) => (
          <li key={row.userId}>
            <span className="n">{row.rank}</span>
            <span className="name" translate="no">{row.name}</span>
            <strong>{row.points}</strong>
          </li>
        ))}
      </ol>
    </section>
  );
}
