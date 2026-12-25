import { useEffect, useState } from 'react';
import { winEstimate } from '../../../shared/winprob.js';
import { team } from '../lib/teams.js';
import { t } from '../i18n/index.js';

/**
 * The first estimate builds a table, which takes a few hundred milliseconds on a slow phone,
 * so it waits until the score has been drawn.
 */
function useEstimate(state) {
  const [sides, setSides] = useState(null);
  useEffect(() => {
    let timer;
    const frame = requestAnimationFrame(() => { timer = setTimeout(() => setSides(winEstimate(state))); });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [state]);
  return sides;
}

/** A two-part meter with both teams named, and always labelled an estimate. */
export function WinEstimate({ state }) {
  const sides = useEstimate(state);
  if (!state?.innings.length || state.complete) return null;
  // Same size before the figures arrive, so nothing below moves.
  const [a, b] = sides ?? [];
  const x = a ? Math.round(a.chance * 100) : 50;
  const words = a && { a: team(a.team).code, x, b: team(b.team).code, y: 100 - x };
  return (
    <div className="estimate">
      <p className="label">{t('win.title')}</p>
      <div className="estimate-bar" role={words ? 'img' : undefined} aria-label={words ? t('win.label', words) : undefined}>
        {a && <span style={{ flexGrow: x, background: team(a.team).color }} />}
        {a && <span style={{ flexGrow: 100 - x, background: team(b.team).color }} />}
      </div>
      <p className="estimate-key" translate="no">
        {words ? <><span>{words.a} <strong>{words.x}%</strong></span><span><strong>{words.y}%</strong> {words.b}</span></> : '\u00a0'}
      </p>
      <p className="hint">{t('win.note')}</p>
    </div>
  );
}
