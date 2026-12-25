// Admin-only panel over POST /simulate. The server enforces the role; this is just the buttons.
import { useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { useMatchApi } from '../lib/match.js';
import { t } from '../i18n/index.js';

/** @type {[string, Record<string, unknown>][]} */
const ACTIONS = [
  ['control.next', {}],
  ['control.four', { runs: 4 }],
  ['control.six', { runs: 6 }],
  ['control.wicket', { wicket: true }],
  ['control.wide', { extraType: 'wide' }],
  ['control.over', { count: 6 }],
  ['control.fiveOvers', { count: 30 }],
];

export function MatchControl({ notify }) {
  const matchApi = useMatchApi();
  const [busy, setBusy] = useState(false);

  async function run(body) {
    setBusy(true);
    try {
      await matchApi('/simulate', { body });
    } catch (e) {
      notify(e.message, 'bad');
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="control">
      <summary><SlidersHorizontal size={16} aria-hidden="true" /> {t('control.title')} <span className="badge">{t('nav.admin')}</span></summary>
      <div>
        {ACTIONS.map(([name, body]) => (
          <button key={name} type="button" className="btn btn-sm" disabled={busy} onClick={() => run(body)}>{t(name)}</button>
        ))}
      </div>
    </details>
  );
}
