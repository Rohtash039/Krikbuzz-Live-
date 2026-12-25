// The match centre's scoreboard: the score dominates, everything else supports it.
import { useEffect, useState } from 'react';
import { Share2, Trophy } from 'lucide-react';
import { ballLabel, currentInnings, MAX_OVERS } from '../../../shared/scorecard.js';
import { rich, t } from '../i18n/index.js';
import { inningsName, outcomeText, resultText } from '../i18n/cricket.js';
import { team } from '../lib/teams.js';
import { partnershipPair, projected, strikeRate } from '../lib/cricket.js';
import { Chip, Crest } from './ui.jsx';
import { WinEstimate } from './WinEstimate.jsx';

/** Screen readers hear the moments that matter, not all thirty balls a minute. */
function announcement(inn, ball) {
  if (!inn || !ball) return '';
  const moment = ball.wicket ? t('hero.sayWicket', { name: ball.wicket.playerOut })
    : ball.runs >= 4 ? t('hero.sayRuns', { runs: ball.runs }) : '';
  const overEnd = ball.legal && inn.legalBalls % 6 === 0 ? t('hero.sayOver', { over: ball.over }) : '';
  return moment || overEnd
    ? `${moment} ${overEnd} ${t('hero.sayScore', { team: inn.battingTeam, runs: inn.runs, wickets: inn.wickets })}` : '';
}

const momentOf = (ball) => {
  if (!ball) return null;
  if (ball.wicket) return { kind: 'w', title: t('hero.wicket'), detail: t('hero.isOut', { name: ball.wicket.playerOut }) };
  if (ball.runs === 6) return { kind: 'six', title: t('hero.six'), detail: ball.striker };
  if (ball.runs === 4) return { kind: 'four', title: t('hero.four'), detail: ball.striker };
  return null;
};

/** A brief, non-blocking burst for boundaries and wickets, only for balls seen live. */
function Moment({ ball, liveFrom, badge = false }) {
  const [shown, setShown] = useState(null);
  useEffect(() => {
    const moment = ball && ball.seq > liveFrom ? momentOf(ball) : null;
    if (!moment) return undefined;
    setShown({ ...moment, seq: ball.seq });
    const timer = setTimeout(() => setShown(null), 1300);
    return () => { clearTimeout(timer); setShown(null); };
    // Once per ball: a moved `liveFrom` must not play an old boundary again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ball?.seq]);
  if (!shown) return null;
  return (
    <div key={shown.seq} className={`moment moment-${shown.kind}${badge ? ' moment-badge' : ''}`} aria-hidden="true">
      {/* The big word is SVG: it is decoration, and as page text a burst during loading was counted
          as the largest content painted, seconds after the page had appeared. */}
      {badge ? <strong>{shown.title}</strong> : (
        <svg className="moment-word" viewBox="0 0 400 96"><text x="200" y="76" textAnchor="middle">{shown.title}</text></svg>
      )}
      <span>{shown.detail}</span>
    </div>
  );
}

function TeamRow({ name, innings, batting = false }) {
  return (
    <div className={`teamrow${batting ? ' batting' : ''}`}>
      <Crest name={name} size={batting ? 52 : 36} />
      <div className="teamrow-name">
        <span className="code" translate="no">{team(name).code}</span>
        <span className="full" translate="no">{name}</span>
      </div>
      <div className="teamrow-score">
        {innings ? (
          <>
            <strong key={batting ? `${innings.runs}-${innings.wickets}` : 'done'}>
              {innings.runs}<i>/{innings.wickets}</i>
            </strong>
            <span>{t('hero.ov', { overs: innings.overs })}</span>
          </>
        ) : <span className="yet">{t('hero.yetToBat')}</span>}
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
      <p>{rich('hero.needed', { runs: inn.requiredRuns, balls: inn.ballsRemaining })}</p>
      <div className="meter" role="img" aria-label={t('hero.meter', { runs: inn.runs, target: inn.target })}>
        <span style={{ width: `${done}%` }} />
        <i style={{ left: `${used}%` }} title={t('hero.ballsUsed')} />
      </div>
      <p className="meter-key"><span>{t('hero.scored', { runs: inn.runs })}</span><span>{t('hero.target', { target: inn.target })}</span></p>
    </div>
  );
}

function Player({ inn, name, strike }) {
  const b = inn.batters[name];
  return (
    <li className={strike ? 'striker' : undefined}>
      <span className="who"><span className="name" translate="no">{name}</span>{strike && <em className="strike">{t('hero.onStrike')}</em>}</span>
      <span className="figs"><strong>{b.runs}</strong><small>{t('hero.batterFigs', { balls: b.balls, rate: strikeRate(b) })}</small></span>
    </li>
  );
}

export function Hero({ state, lastBall, liveFrom, lastOutcome, compact, onShare }) {
  const inn = currentInnings(state);
  if (!inn) {
    return <section className="hero hero-empty"><p>{t('hero.waiting')}</p></section>;
  }
  // The second half of a pair is a chase; the first half's figures sit under it.
  const chasing = inn.innings % 2 === 0;
  const earlier = chasing ? state.innings[inn.innings - 2] : null;
  const tone = team(inn.battingTeam);
  const bowler = inn.bowlers[inn.bowler];
  const pair = partnershipPair(inn);
  const projection = projected(inn);

  return (
    <section className={`hero${compact ? ' hero-compact' : ''}`} aria-label={t('hero.scoreboard')}
      style={{ '--team': tone.color, '--team-deep': tone.deep }}>
      {lastOutcome && !state.result && inn.innings === 1 && inn.legalBalls < 36 && (
        <p className="lastresult"><Trophy size={14} aria-hidden="true" /> {t('hero.lastMatch', { result: outcomeText(lastOutcome) })}</p>
      )}

      <div className="hero-top">
        <span className="pill">{inningsName(inn.innings)} · T20</span>
        {compact && <Moment ball={lastBall} liveFrom={liveFrom} badge />}
        <span className="hero-right">
          <span className="crr">{t('hero.crr')} <strong>{inn.runRate.toFixed(2)}</strong></span>
          <button type="button" className="icon-btn share" onClick={onShare} aria-label={t('hero.shareMatch')}>
            <Share2 size={17} aria-hidden="true" />
          </button>
        </span>
      </div>

      <TeamRow name={inn.battingTeam} innings={inn} batting />
      <TeamRow name={inn.bowlingTeam} innings={earlier} />
      {inn.innings > 2 && (
        // The boxes above are the super over; keep the match itself in view.
        <p className="hint matchline">
          {t('hero.matchLine', { line: state.innings.slice(0, 2).map((i) => `${team(i.battingTeam).code} ${i.runs}/${i.wickets} (${i.overs})`).join(' · ') })}
        </p>
      )}

      {state.result
        ? <p className="result"><Trophy size={18} aria-hidden="true" /> {resultText(state)}</p>
        : chasing && <Chase inn={inn} />}

      {!compact && (
        <div className="hero-detail">
          <Moment ball={lastBall} liveFrom={liveFrom} />
          <WinEstimate state={state} />
          <dl className="stats">
            {state.result ? <Stat label={t('hero.ballsToSpare')} value={inn.ballsRemaining} />
              : chasing ? <Stat label={t('hero.requiredRate')} value={inn.requiredRate.toFixed(2)} />
                : <Stat label={t('hero.projected')} value={projection ?? '—'} />}
            <Stat label={t('hero.partnership')} value={`${inn.partnership.runs} (${inn.partnership.balls})`} />
            <Stat label={t('hero.extras')} value={inn.extras.total} />
          </dl>

          <div className="crease">
            <ul aria-label={t('hero.crease')}>
              {pair.map((name) => <Player key={name} inn={inn} name={name} strike={name === inn.striker} />)}
              {pair.length < 2 && <li className="vacant">{t('hero.newBatter')}</li>}
            </ul>
            {bowler && (
              <div className="bowler">
                <span className="label">{t('hero.bowling')}</span>
                <span className="who" translate="no">{bowler.name}</span>
                <span className="figs">
                  <strong>{bowler.wickets}-{bowler.runs}</strong>
                  <small>{t('hero.bowlerFigs', { overs: bowler.overs, economy: bowler.economy.toFixed(1) })}</small>
                </span>
              </div>
            )}
          </div>

          <div className="thisover">
            <span className="label">{t('common.overNumber', { over: inn.overNumber })}</span>
            <span className="balls">
              {inn.thisOver.map((label, i) => <Chip key={i} label={label} />)}
              {Array.from({ length: Math.max(0, 6 - inn.thisOver.length) }, (_, i) => <span key={`x${i}`} className="chip chip-next" />)}
            </span>
            <span className="overruns">{t('common.runs', { count: inn.overRuns })}</span>
          </div>
        </div>
      )}
      <p className="sr-only" aria-live="polite">{announcement(inn, lastBall)}</p>
      <span className="sr-only">{t('hero.lastBall', { label: lastBall ? ballLabel(lastBall) : t('hero.none') })}</span>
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
      <strong translate="no">{team(inn.battingTeam).code} {inn.runs}/{inn.wickets}</strong>
      <span>{t('hero.ov', { overs: inn.overs })}</span>
      <span className="right">{inn.target && !inn.complete
        ? t('hero.need', { runs: inn.requiredRuns, balls: inn.ballsRemaining }) : `${t('hero.crr')} ${inn.runRate.toFixed(2)}`}</span>
    </div>
  );
}
