// The match centre's scoreboard: the score dominates, everything else supports it.
import { useEffect, useState } from 'react';
import { Share2, Trophy } from 'lucide-react';
import { ballLabel, currentInnings, MAX_OVERS, inningsName } from '../../../shared/scorecard.js';
import { team } from '../lib/teams.js';
import { partnershipPair, projected, strikeRate } from '../lib/cricket.js';
import { Chip, Crest } from './ui.jsx';

/** Screen readers hear the moments that matter, not all thirty balls a minute. */
function announcement(inn, ball) {
  if (!inn || !ball) return '';
  const moment = ball.wicket ? `Wicket, ${ball.wicket.playerOut}.` : ball.runs >= 4 ? `${ball.runs} runs.` : '';
  const overEnd = ball.legal && inn.legalBalls % 6 === 0 ? `End of over ${ball.over}.` : '';
  return moment || overEnd ? `${moment} ${overEnd} ${inn.battingTeam} ${inn.runs} for ${inn.wickets}.` : '';
}

const momentOf = (ball) => {
  if (!ball) return null;
  if (ball.wicket) return { kind: 'w', title: 'WICKET', detail: `${ball.wicket.playerOut} is out` };
  if (ball.runs === 6) return { kind: 'six', title: 'SIX', detail: ball.striker };
  if (ball.runs === 4) return { kind: 'four', title: 'FOUR', detail: ball.striker };
  return null;
};

/** A brief, non-blocking burst for boundaries and wickets, only for balls seen live. */
function Moment({ ball, liveFrom, badge }) {
  const [shown, setShown] = useState(null);
  useEffect(() => {
    const moment = ball && ball.seq > liveFrom ? momentOf(ball) : null;
    if (!moment) return undefined;
    setShown({ ...moment, seq: ball.seq });
    const timer = setTimeout(() => setShown(null), 1300);
    return () => { clearTimeout(timer); setShown(null); };
  }, [ball?.seq]);
  if (!shown) return null;
  return (
    <div key={shown.seq} className={`moment moment-${shown.kind}${badge ? ' moment-badge' : ''}`} aria-hidden="true">
      <strong>{shown.title}</strong>
      <span>{shown.detail}</span>
    </div>
  );
}

function TeamRow({ name, innings, batting }) {
  return (
    <div className={`teamrow${batting ? ' batting' : ''}`}>
      <Crest name={name} size={batting ? 52 : 36} />
      <div className="teamrow-name">
        <span className="code">{team(name).code}</span>
        <span className="full">{name}</span>
      </div>
      <div className="teamrow-score">
        {innings ? (
          <>
            <strong key={batting ? `${innings.runs}-${innings.wickets}` : 'done'}>
              {innings.runs}<i>/{innings.wickets}</i>
            </strong>
            <span>{innings.overs} ov</span>
          </>
        ) : <span className="yet">Yet to bat</span>}
      </div>
    </div>
  );
}

const Stat = ({ label, value }) => (
  <div className="stat"><dt>{label}</dt><dd>{value}</dd></div>
);

function Chase({ inn }) {
  const done = Math.min(100, (inn.runs / inn.target) * 100);
  const used = (inn.legalBalls / ((inn.maxOvers ?? MAX_OVERS) * 6)) * 100;
  return (
    <div className="chase">
      <p><strong>{inn.requiredRuns}</strong> needed from <strong>{inn.ballsRemaining}</strong> balls</p>
      <div className="meter" role="img" aria-label={`${inn.runs} of ${inn.target} runs scored`}>
        <span style={{ width: `${done}%` }} />
        <i style={{ left: `${used}%` }} title="Balls used" />
      </div>
      <p className="meter-key"><span>{inn.runs} scored</span><span>Target {inn.target}</span></p>
    </div>
  );
}

function Player({ inn, name, strike }) {
  const b = inn.batters[name];
  return (
    <li className={strike ? 'striker' : undefined}>
      <span className="who"><span className="name">{name}</span>{strike && <em className="strike">On strike</em>}</span>
      <span className="figs"><strong>{b.runs}</strong><small>{b.balls}b · SR {strikeRate(b)}</small></span>
    </li>
  );
}

export function Hero({ state, lastBall, liveFrom, lastResult, compact, onShare }) {
  const inn = currentInnings(state);
  if (!inn) {
    return <section className="hero hero-empty"><p>The toss is done. Waiting for the first ball…</p></section>;
  }
  // The second half of a pair is a chase; the first half's figures sit under it.
  const chasing = inn.innings % 2 === 0;
  const earlier = chasing ? state.innings[inn.innings - 2] : null;
  const tone = team(inn.battingTeam);
  const bowler = inn.bowlers[inn.bowler];
  const pair = partnershipPair(inn);
  const projection = projected(inn);

  return (
    <section className={`hero${compact ? ' hero-compact' : ''}`} aria-label="Scoreboard"
      style={{ '--team': tone.color, '--team-deep': tone.deep }}>
      {lastResult && !state.result && inn.innings === 1 && inn.legalBalls < 36 && (
        <p className="lastresult"><Trophy size={14} aria-hidden="true" /> Last match: {lastResult}</p>
      )}

      <div className="hero-top">
        <span className="pill">{inningsName(inn.innings)} · T20</span>
        {compact && <Moment ball={lastBall} liveFrom={liveFrom} badge />}
        <span className="hero-right">
          <span className="crr">CRR <strong>{inn.runRate.toFixed(2)}</strong></span>
          <button type="button" className="icon-btn share" onClick={onShare} aria-label="Share this match">
            <Share2 size={17} aria-hidden="true" />
          </button>
        </span>
      </div>

      <TeamRow name={inn.battingTeam} innings={inn} batting />
      <TeamRow name={inn.bowlingTeam} innings={earlier} />
      {inn.innings > 2 && (
        // The boxes above are the super over; keep the match itself in view.
        <p className="hint matchline">
          Match: {state.innings.slice(0, 2).map((i) => `${team(i.battingTeam).code} ${i.runs}/${i.wickets} (${i.overs})`).join(' · ')}
        </p>
      )}

      {state.result
        ? <p className="result"><Trophy size={18} aria-hidden="true" /> {state.result}</p>
        : chasing && <Chase inn={inn} />}

      {!compact && (
        <div className="hero-detail">
          <Moment ball={lastBall} liveFrom={liveFrom} />
          <dl className="stats">
            {state.result ? <Stat label="Balls to spare" value={inn.ballsRemaining} />
              : chasing ? <Stat label="Required rate" value={inn.requiredRate.toFixed(2)} />
                : <Stat label="Projected" value={projection ?? '—'} />}
            <Stat label="Partnership" value={`${inn.partnership.runs} (${inn.partnership.balls})`} />
            <Stat label="Extras" value={inn.extras.total} />
          </dl>

          <div className="crease">
            <ul aria-label="At the crease">
              {pair.map((name) => <Player key={name} inn={inn} name={name} strike={name === inn.striker} />)}
              {pair.length < 2 && <li className="vacant">New batter on the way</li>}
            </ul>
            {bowler && (
              <div className="bowler">
                <span className="label">Bowling</span>
                <span className="who">{bowler.name}</span>
                <span className="figs">
                  <strong>{bowler.wickets}-{bowler.runs}</strong>
                  <small>{bowler.overs} ov · Econ {bowler.economy.toFixed(1)}</small>
                </span>
              </div>
            )}
          </div>

          <div className="thisover">
            <span className="label">Over {inn.overNumber}</span>
            <span className="balls">
              {inn.thisOver.map((label, i) => <Chip key={i} label={label} />)}
              {Array.from({ length: Math.max(0, 6 - inn.thisOver.length) }, (_, i) => <span key={`x${i}`} className="chip chip-next" />)}
            </span>
            <span className="overruns">{inn.overRuns} {inn.overRuns === 1 ? 'run' : 'runs'}</span>
          </div>
        </div>
      )}
      <p className="sr-only" aria-live="polite">{announcement(inn, lastBall)}</p>
      <span className="sr-only">Last ball: {lastBall ? ballLabel(lastBall) : 'none'}</span>
    </section>
  );
}

/** Slim score that stays on screen once the hero has scrolled away (phones). */
export function MiniScore({ state, visible }) {
  const inn = currentInnings(state);
  if (!inn) return null;
  return (
    <div className={`miniscore${visible ? ' show' : ''}`} aria-hidden="true">
      <Crest name={inn.battingTeam} size={26} />
      <strong>{team(inn.battingTeam).code} {inn.runs}/{inn.wickets}</strong>
      <span>{inn.overs} ov</span>
      <span className="right">{inn.target && !inn.complete ? `Need ${inn.requiredRuns} off ${inn.ballsRemaining}` : `CRR ${inn.runRate.toFixed(2)}`}</span>
    </div>
  );
}
