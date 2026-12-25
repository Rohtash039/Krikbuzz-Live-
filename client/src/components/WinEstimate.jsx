import { useMemo } from 'react';
import { winEstimate } from '../../../shared/winprob.js';
import { team } from '../lib/teams.js';
import { t } from '../i18n/index.js';

/** A two-part meter with both teams named, and always labelled an estimate. */
export function WinEstimate({ state }) {
  const sides = useMemo(() => winEstimate(state), [state]);
  if (!sides) return null;
  const [a, b] = sides;
  const x = Math.round(a.chance * 100);
  const words = { a: team(a.team).code, x, b: team(b.team).code, y: 100 - x };
  return (
    <div className="estimate">
      <p className="label">{t('win.title')}</p>
      <div className="estimate-bar" role="img" aria-label={t('win.label', words)}>
        <span style={{ flexGrow: x, background: team(a.team).color }} />
        <span style={{ flexGrow: 100 - x, background: team(b.team).color }} />
      </div>
      <p className="estimate-key" translate="no">
        <span>{words.a} <strong>{words.x}%</strong></span>
        <span><strong>{words.y}%</strong> {words.b}</span>
      </p>
      <p className="hint">{t('win.note')}</p>
    </div>
  );
}
