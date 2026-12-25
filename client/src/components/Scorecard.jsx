import { useState } from 'react';
import { ClipboardList, Share2 } from 'lucide-react';
import { team } from '../lib/teams.js';
import { strikeRate } from '../lib/cricket.js';
import { Crest, Empty } from './ui.jsx';
import { ShareImage } from './ShareImage.jsx';
import { t } from '../i18n/index.js';
import { howOut, resultText } from '../i18n/cricket.js';
import { SITE_NAME } from '../../../shared/brand.js';

async function share(state, notify) {
  const text = state.innings.map((i) => `${i.battingTeam} ${i.runs}/${i.wickets} (${i.overs})`).join(' v ')
    + (state.result ? `. ${resultText(state)}` : '');
  try {
    if (navigator.share) await navigator.share({ title: SITE_NAME, text, url: location.origin });
    else {
      await navigator.clipboard.writeText(`${text} ${location.origin}`);
      notify(t('card.copied'), 'good');
    }
  } catch (e) {
    if (e.name !== 'AbortError') notify(t('card.shareFailed'), 'bad');
  }
}

function Innings({ inn }) {
  return (
    <section className="card innings">
      <header style={{ '--team': team(inn.battingTeam).color }}>
        <Crest name={inn.battingTeam} size={36} />
        <h3 translate="no">{inn.battingTeam}</h3>
        <p><strong>{inn.runs}/{inn.wickets}</strong><span>{t('hero.ov', { overs: inn.overs })}</span></p>
      </header>

      <div className="tablewrap">
        <table>
          <caption className="sr-only">{t('card.batting', { team: inn.battingTeam })}</caption>
          <thead><tr><th scope="col">{t('card.batter')}</th><th scope="col">{t('card.r')}</th><th scope="col">{t('card.b')}</th><th scope="col" translate="no">4s</th><th scope="col" translate="no">6s</th><th scope="col">{t('card.sr')}</th></tr></thead>
          <tbody>
            {Object.values(inn.batters).map((b) => (
              <tr key={b.name} className={b.out ? undefined : 'notout'}>
                <th scope="row"><span translate="no">{b.name}</span><small>{howOut(b)}</small></th>
                <td className="strong">{b.runs}</td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td><td>{strikeRate(b)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="extras">
        <span>{t('card.extras')} <strong>{inn.extras.total}</strong></span>
        <span translate="no">w {inn.extras.wide} · nb {inn.extras.noball} · b {inn.extras.bye} · lb {inn.extras.legbye}{inn.extras.penalty ? ` · pen ${inn.extras.penalty}` : ''}</span>
      </p>

      <div className="tablewrap">
        <table>
          <caption className="sr-only">{t('card.bowling', { team: inn.bowlingTeam })}</caption>
          <thead><tr><th scope="col">{t('card.bowler')}</th><th scope="col">{t('card.o')}</th><th scope="col">{t('card.r')}</th><th scope="col">{t('card.w')}</th><th scope="col">{t('card.econ')}</th></tr></thead>
          <tbody>
            {Object.values(inn.bowlers).map((b) => (
              <tr key={b.name}>
                <th scope="row" translate="no">{b.name}</th><td>{b.overs}</td><td>{b.runs}</td><td className="strong">{b.wickets}</td><td>{b.economy.toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {inn.fallOfWickets.length > 0 && (
        <div className="fow">
          <h4>{t('card.fall')}</h4>
          <ol>
            {inn.fallOfWickets.map((w) => (
              <li key={w.wicket}><strong>{w.runs}/{w.wicket}</strong><span translate="no">{w.player}</span><small>{t('hero.ov', { overs: w.overs })}</small></li>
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
    return <Empty Icon={ClipboardList} title={t('card.empty')}>{t('card.emptyNote')}</Empty>;
  }
  const active = state.innings[picked ?? state.innings.length - 1] ?? state.innings.at(-1);

  return (
    <div>
      <div className="toolbar">
        <div className="segmented" role="group" aria-label={t('card.choose')}>
          {state.innings.map((inn, i) => (
            <button key={inn.innings} type="button" aria-pressed={active === inn} onClick={() => setPicked(i)}>
              {t(inn.innings > 2 ? 'card.superTab' : 'card.inningsTab', { team: team(inn.battingTeam).code })}
            </button>
          ))}
        </div>
        <ShareImage state={state} notify={notify} />
        <button type="button" className="btn btn-sm" onClick={() => share(state, notify)}>
          <Share2 size={15} aria-hidden="true" /> {t('common.share')}
        </button>
      </div>
      <Innings inn={active} />
    </div>
  );
}
