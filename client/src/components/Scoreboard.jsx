import { ballLabel, currentInnings } from '../../../shared/scorecard.js';

export const chipClass = (label) =>
  `chip ${label === 'W' ? 'chip-w' : label === '6' ? 'chip-6' : label === '4' ? 'chip-4' : ''}`;

/** Screen readers hear the moments that matter, not all thirty balls a minute. */
function announcement(inn, ball) {
  if (!inn || !ball) return '';
  const moment = ball.wicket ? `Wicket, ${ball.wicket.playerOut}.` : ball.runs >= 4 ? `${ball.runs} runs.` : '';
  const overEnd = ball.legal && inn.legalBalls % 6 === 0 ? `End of over ${ball.over}.` : '';
  return moment || overEnd ? `${moment} ${overEnd} ${inn.battingTeam} ${inn.runs} for ${inn.wickets}.` : '';
}

export function Scoreboard({ state, lastBall }) {
  const inn = currentInnings(state);
  if (!inn) return <section className="board"><p>Waiting for the first ball…</p></section>;
  const first = state.innings.length > 1 ? state.innings[0] : null;

  return (
    <section className="board" aria-label="Scoreboard">
      <p className="teams">{inn.battingTeam} <span>v</span> {inn.bowlingTeam}</p>
      <div className="score">
        <strong>{inn.runs}/{inn.wickets}</strong>
        <span>{inn.overs} ov</span>
        <span className="rr">CRR {inn.runRate.toFixed(2)}</span>
      </div>
      <p className="context">
        {state.result
          ?? (inn.target
            ? `Need ${inn.requiredRuns} from ${inn.ballsRemaining} balls · RRR ${inn.requiredRate.toFixed(2)}`
            : 'First innings')}
        {first && <> · {first.battingTeam} {first.runs}/{first.wickets}</>}
      </p>
      <ul className="crease">
        {[inn.striker, inn.nonStriker].map((name, i) => name && (
          <li key={name}>
            <span>{name}{i === 0 && <abbr title="on strike"> *</abbr>}</span>
            <span>{inn.batters[name].runs} ({inn.batters[name].balls})</span>
          </li>
        ))}
        {inn.bowler && (
          <li className="bowling">
            <span>{inn.bowler}</span>
            <span>{inn.bowlers[inn.bowler].wickets}/{inn.bowlers[inn.bowler].runs} ({inn.bowlers[inn.bowler].overs})</span>
          </li>
        )}
      </ul>
      <p className="over"><span className="sr-only">This over: </span>
        {inn.thisOver.map((label, i) => <span key={i} className={chipClass(label)}>{label}</span>)}
      </p>
      <p className="sr-only" aria-live="polite">{announcement(inn, lastBall)}</p>
    </section>
  );
}

export function Feed({ balls, summaries }) {
  if (!balls.length) return <p className="empty">No balls yet. The next one is moments away.</p>;
  return (
    <>
      {summaries.slice(0, 2).map((s) => (
        <article className="card summary" key={`${s.run}-${s.innings}`}>
          <h3>Innings summary{s.source === 'ai' && <span className="tag">AI</span>}</h3>
          <p>{s.headline}</p>
          <ul>{s.highlights.map((h) => <li key={h}>{h}</li>)}</ul>
        </article>
      ))}
      <ol className="feed" aria-label="Ball by ball, newest first">
        {[...balls].reverse().map((ball) => (
          <li key={ball.seq}>
            <span className="num">{ball.over - 1}.{ball.ball}</span>
            <span className={chipClass(ballLabel(ball))}>{ballLabel(ball)}</span>
            <p>{ball.commentary}{ball.commentarySource === 'ai' && <span className="tag">AI</span>}</p>
          </li>
        ))}
      </ol>
    </>
  );
}

export function Scorecard({ state }) {
  if (!state?.innings.length) return <p className="empty">The scorecard appears after the first ball.</p>;
  return state.innings.map((inn) => (
    <section className="card" key={inn.innings}>
      <h3>{inn.battingTeam} <span>{inn.runs}/{inn.wickets} ({inn.overs})</span></h3>
      <table>
        <caption className="sr-only">{inn.battingTeam} batting</caption>
        <thead><tr><th scope="col">Batter</th><th scope="col">R</th><th scope="col">B</th><th scope="col">4s</th><th scope="col">6s</th></tr></thead>
        <tbody>
          {Object.values(inn.batters).map((b) => (
            <tr key={b.name}>
              <th scope="row">{b.name}<small>{b.out ? b.howOut : 'not out'}</small></th>
              <td>{b.runs}</td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="extras">Extras {inn.extras.total} (w {inn.extras.wide}, nb {inn.extras.noball}, b {inn.extras.bye}, lb {inn.extras.legbye})</p>
      <table>
        <caption className="sr-only">{inn.bowlingTeam} bowling</caption>
        <thead><tr><th scope="col">Bowler</th><th scope="col">O</th><th scope="col">R</th><th scope="col">W</th><th scope="col">Econ</th></tr></thead>
        <tbody>
          {Object.values(inn.bowlers).map((b) => (
            <tr key={b.name}><th scope="row">{b.name}</th><td>{b.overs}</td><td>{b.runs}</td><td>{b.wickets}</td><td>{b.economy.toFixed(1)}</td></tr>
          ))}
        </tbody>
      </table>
      {inn.fallOfWickets.length > 0 && (
        <p className="extras">Fall: {inn.fallOfWickets.map((w) => `${w.runs}/${w.wicket} ${w.player} (${w.overs})`).join(', ')}</p>
      )}
    </section>
  ));
}
