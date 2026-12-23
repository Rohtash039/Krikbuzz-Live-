import { useState } from 'react';
import { ClipboardList, Share2 } from 'lucide-react';
import { team } from '../lib/teams.js';
import { strikeRate } from '../lib/cricket.js';
import { Crest, Empty } from './ui.jsx';

async function share(state, notify) {
  const text = state.innings.map((i) => `${i.battingTeam} ${i.runs}/${i.wickets} (${i.overs})`).join(' v ')
    + (state.result ? `. ${state.result}` : '');
  try {
    if (navigator.share) await navigator.share({ title: 'Krikbuzz Live', text, url: location.origin });
    else {
      await navigator.clipboard.writeText(`${text} ${location.origin}`);
      notify('Score copied to the clipboard.', 'good');
    }
  } catch (e) {
    if (e.name !== 'AbortError') notify('Could not share the score.', 'bad');
  }
}

function Innings({ inn }) {
  return (
    <section className="card innings">
      <header style={{ '--team': team(inn.battingTeam).color }}>
        <Crest name={inn.battingTeam} size={36} />
        <h3>{inn.battingTeam}</h3>
        <p><strong>{inn.runs}/{inn.wickets}</strong><span>{inn.overs} ov</span></p>
      </header>

      <div className="tablewrap">
        <table>
          <caption className="sr-only">{inn.battingTeam} batting</caption>
          <thead><tr><th scope="col">Batter</th><th scope="col">R</th><th scope="col">B</th><th scope="col">4s</th><th scope="col">6s</th><th scope="col">SR</th></tr></thead>
          <tbody>
            {Object.values(inn.batters).map((b) => (
              <tr key={b.name} className={b.out ? undefined : 'notout'}>
                <th scope="row">{b.name}<small>{b.out ? b.howOut : 'not out'}</small></th>
                <td className="strong">{b.runs}</td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td><td>{strikeRate(b)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="extras">
        <span>Extras <strong>{inn.extras.total}</strong></span>
        <span>w {inn.extras.wide} · nb {inn.extras.noball} · b {inn.extras.bye} · lb {inn.extras.legbye}{inn.extras.penalty ? ` · pen ${inn.extras.penalty}` : ''}</span>
      </p>

      <div className="tablewrap">
        <table>
          <caption className="sr-only">{inn.bowlingTeam} bowling</caption>
          <thead><tr><th scope="col">Bowler</th><th scope="col">O</th><th scope="col">R</th><th scope="col">W</th><th scope="col">Econ</th></tr></thead>
          <tbody>
            {Object.values(inn.bowlers).map((b) => (
              <tr key={b.name}>
                <th scope="row">{b.name}</th><td>{b.overs}</td><td>{b.runs}</td><td className="strong">{b.wickets}</td><td>{b.economy.toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {inn.fallOfWickets.length > 0 && (
        <div className="fow">
          <h4>Fall of wickets</h4>
          <ol>
            {inn.fallOfWickets.map((w) => (
              <li key={w.wicket}><strong>{w.runs}/{w.wicket}</strong><span>{w.player}</span><small>{w.overs} ov</small></li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}

export function Scorecard({ state, notify }) {
  const [picked, setPicked] = useState(null);
  if (!state?.innings.length) {
    return <Empty Icon={ClipboardList} title="No scorecard yet">It appears after the first ball.</Empty>;
  }
  const active = state.innings[picked ?? state.innings.length - 1] ?? state.innings.at(-1);

  return (
    <div>
      <div className="toolbar">
        <div className="segmented" role="group" aria-label="Choose an innings">
          {state.innings.map((inn, i) => (
            <button key={inn.innings} type="button" aria-pressed={active === inn} onClick={() => setPicked(i)}>
              {team(inn.battingTeam).code} {inn.innings > 2 ? 'super over' : 'innings'}
            </button>
          ))}
        </div>
        <button type="button" className="btn btn-sm" onClick={() => share(state, notify)}>
          <Share2 size={15} aria-hidden="true" /> Share
        </button>
      </div>
      <Innings inn={active} />
    </div>
  );
}
