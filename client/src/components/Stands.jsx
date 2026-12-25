// Partnerships and bowling as labelled bars, and the moments of the match. All read from the
// scorecard, so they are there after the balls themselves are gone.
import { team } from '../lib/teams.js';
import { t } from '../i18n/index.js';
import { inningsName } from '../i18n/cricket.js';

/** One bar per row in the team's colour, every value written out beside it. */
function Bars({ rows, colour }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="bars">
      {rows.map((row) => (
        <li key={row.key}>
          <span className="bars-name" translate="no">{row.name}</span>
          <span className="bars-detail">{row.detail}</span>
          <span className="bars-track"><i style={{ width: `${(row.value / max) * 100}%`, background: colour }} /></span>
        </li>
      ))}
    </ul>
  );
}

function standsOf(inn) {
  const current = inn.partnership?.runs || inn.partnership?.balls ? [{ ...inn.partnership, unbroken: true }] : [];
  return [...(inn.partnerships ?? []), ...current].map((s, i) => ({
    key: i,
    name: s.pair?.join(' & ') ?? '',
    value: s.runs,
    detail: t('charts.standFigs', { runs: s.runs, balls: s.balls }) + (s.unbroken ? ` · ${t('charts.unbroken')}` : ''),
  }));
}

const bowlingOf = (inn) => Object.values(inn.bowlers).map((b) => ({
  key: b.name,
  name: b.name,
  value: b.runs,
  detail: [t('common.runs', { count: b.runs }), t('charts.wickets', { count: b.wickets }),
    t('hero.bowlerFigs', { overs: b.overs, economy: b.economy.toFixed(1) })].join(' · '),
}));

/** @type {[string, (inn: any) => any[], (inn: any) => string][]} */
const CARDS = [
  ['charts.partnerships', standsOf, (inn) => inn.battingTeam],
  ['charts.bowlers', bowlingOf, (inn) => inn.bowlingTeam],
];

/** A card each for the two main innings. Older scorecards without stands show none. */
export function Stands({ state }) {
  const innings = state.innings.slice(0, 2);
  return CARDS.map(([title, rowsOf, sideOf]) => (
    <section className="card" key={title}>
      <h3>{t(title)}</h3>
      {innings.map((inn) => {
        const rows = rowsOf(inn);
        if (!rows.length) return null;
        const side = team(sideOf(inn));
        return (
          <div key={inn.innings}>
            <h4><span translate="no">{side.code}</span> · {inningsName(inn.innings)}</h4>
            <Bars rows={rows} colour={side.color} />
          </div>
        );
      })}
    </section>
  ));
}

/** Newest first. */
export function Moments({ state }) {
  const all = state.innings.flatMap((inn) => (inn.moments ?? []).map((m, i) => ({ ...m, inn, key: `${inn.innings}-${i}` })));
  if (!all.length) return null;
  return (
    <section className="card">
      <h3>{t('moments.title')}</h3>
      <ol className="moments">
        {all.reverse().map((m) => (
          <li key={m.key} style={{ '--team': team(m.inn.battingTeam).color }}>
            <span className="moments-at" translate="no">{team(m.inn.battingTeam).code} {m.score} · {m.at}</span>
            <span className={m.kind === 'wicket' ? 'moments-wicket' : undefined}>
              {t(`moments.${m.kind}`, { ...m, team: m.inn.battingTeam, pair: m.pair?.join(' & ') })}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
