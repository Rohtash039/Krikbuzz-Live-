// Admin-only panel over POST /simulate. The server enforces the role; this is just the buttons.
import { useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { useMatchApi } from '../lib/match.js';

const ACTIONS = [
  ['Next ball', {}],
  ['Four', { runs: 4 }],
  ['Six', { runs: 6 }],
  ['Wicket', { wicket: true }],
  ['Wide', { extraType: 'wide' }],
  ['One over', { count: 6 }],
  ['Five overs', { count: 30 }],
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
      <summary><SlidersHorizontal size={16} aria-hidden="true" /> Match control <span className="badge">Admin</span></summary>
      <div>
        {ACTIONS.map(([name, body]) => (
          <button key={name} type="button" className="btn btn-sm" disabled={busy} onClick={() => run(body)}>{name}</button>
        ))}
      </div>
    </details>
  );
}
