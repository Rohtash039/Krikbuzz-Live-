// Match charts. Each team keeps its colour everywhere; every value is also in the table view.
import { useLayoutEffect, useRef, useState } from 'react';
import { ChartColumn } from 'lucide-react';
import { MAX_OVERS } from '../../../shared/scorecard.js';
import { team } from '../lib/teams.js';
import { overByOver, strikeRate } from '../lib/cricket.js';
import { Avatar, Crest, Empty } from './ui.jsx';
import { Moments, Stands } from './Stands.jsx';
import { t } from '../i18n/index.js';

/** @returns {[import('react').RefObject<HTMLDivElement>, number]} */
function useWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

const H = 230;
const PAD = { top: 16, right: 40, bottom: 26, left: 34 };
const stepFor = (v) => [5, 10, 20, 25, 50, 100].find((s) => v / s <= 5) ?? 100;
const niceMax = (v) => Math.ceil(v / stepFor(v)) * stepFor(v);

/** Overs as a number on the axis: 13.2 means 13 and two sixths. */
const overPoint = (legalBalls) => legalBalls / 6;

function seriesOf(state) {
  return state.innings.slice(0, 2).map((inn) => {
    const overs = overByOver(inn);
    const wickets = inn.fallOfWickets.map((w) => {
      const [o, b] = w.overs.split('.').map(Number);
      return { x: o + b / 6, y: w.runs, player: w.player };
    });
    const ends = overs.map((o) => ({
      x: o.live ? overPoint(inn.legalBalls) : Math.min(o.over, overPoint(inn.legalBalls)), y: o.total,
    }));
    return {
      inn,
      ...team(inn.battingTeam),
      overs,
      points: [{ x: 0, y: 0 }, ...ends, ...wickets].sort((p, q) => p.x - q.x || p.y - q.y),
      wickets,
    };
  });
}

/** Length of the match in overs, for the x axis. */
const oversOf = (series) => series[0]?.inn.maxOvers ?? MAX_OVERS;

function Axes({ width, max, y, overs }) {
  const x = (over) => PAD.left + (over / overs) * (width - PAD.left - PAD.right);
  return (
    <g className="axis">
      {Array.from({ length: max / stepFor(max) + 1 }, (_, i) => i * stepFor(max)).map((tick) => (
        <g key={tick}>
          <line x1={PAD.left} x2={width - PAD.right} y1={y(tick)} y2={y(tick)} className={tick ? 'grid' : 'base'} />
          <text x={PAD.left - 8} y={y(tick) + 4} textAnchor="end">{tick}</text>
        </g>
      ))}
      {Array.from({ length: Math.floor(overs / 5) + 1 }, (_, i) => i * 5).map((o) => <text key={o} x={x(o)} y={H - 8} textAnchor="middle">{o}</text>)}
    </g>
  );
}

/** Hover or arrow keys pick an over; the tooltip lists every team at that over. */
function Plot({ width, label, series, slots = undefined, children, value }) {
  const [over, setOver] = useState(null);
  const inner = width - PAD.left - PAD.right;
  const last = Math.max(1, ...series.map((s) => s.overs.length));
  const pick = (clientX, box) => {
    const at = ((clientX - box.left - PAD.left) / inner) * oversOf(series);
    setOver(Math.min(last, Math.max(1, slots ? Math.ceil(at) : Math.round(at))));
  };
  const rows = over ? series.map((s) => ({ s, o: s.overs[over - 1] })).filter((r) => r.o) : [];
  const cx = over ? PAD.left + ((slots ? over - 0.5 : over) / oversOf(series)) * inner : 0;
  return (
    <div className="plot">
      <svg width={width} height={H} role="img" aria-label={label} tabIndex={0}
        onPointerMove={(e) => pick(e.clientX, e.currentTarget.getBoundingClientRect())}
        onPointerLeave={() => setOver(null)} onBlur={() => setOver(null)}
        onKeyDown={(e) => {
          const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
          if (!step) return;
          e.preventDefault();
          setOver((o) => Math.min(last, Math.max(1, (o ?? 0) + step)));
        }}>
        {over && <line className="crosshair" x1={cx} x2={cx} y1={PAD.top} y2={H - PAD.bottom} />}
        {children}
      </svg>
      {rows.length > 0 && (
        <div className="tooltip" style={{ left: Math.min(Math.max(cx, 80), width - 80) }} aria-live="polite">
          <span>{t('common.overNumber', { over })}</span>
          {rows.map(({ s, o }) => (
            <p key={s.code}>
              <i style={{ background: s.color }} />
              <strong>{value(o)}</strong>
              <span translate="no">{s.code}{o.wickets.length ? ` · ${t('feed.wkt', { count: o.wickets.length })}` : ''}</span>
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

function Legend({ series }) {
  return (
    <ul className="legend">
      {series.map((s) => <li key={s.code} translate="no"><i style={{ background: s.color }} />{s.name}</li>)}
      <li><i className="wkt" />{t('charts.wicket')}</li>
    </ul>
  );
}

function Worm({ series, width, target }) {
  const max = niceMax(Math.max(20, target ?? 0, ...series.map((s) => s.inn.runs)));
  const x = (over) => PAD.left + (over / oversOf(series)) * (width - PAD.left - PAD.right);
  const y = (runs) => PAD.top + (1 - runs / max) * (H - PAD.top - PAD.bottom);
  // End labels sit apart vertically when the two lines finish close together.
  const ends = series.map((s) => ({ s, x: x(s.points.at(-1).x), y: y(s.points.at(-1).y) }));
  if (ends.length === 2 && Math.abs(ends[0].y - ends[1].y) < 14 && Math.abs(ends[0].x - ends[1].x) < 40) {
    const [high, low] = ends[0].y < ends[1].y ? ends : [ends[1], ends[0]];
    high.y -= 7;
    low.y += 7;
  }
  return (
    <Plot width={width} label={t('charts.cumulative')} series={series} value={(o) => o.total}>
      <Axes width={width} max={max} y={y} overs={oversOf(series)} />
      {target && (
        <g className="reference">
          <line x1={PAD.left} x2={width - PAD.right} y1={y(target)} y2={y(target)} />
          <text x={PAD.left + 6} y={y(target) - 5}>{t('hero.target', { target })}</text>
        </g>
      )}
      {series.map((s) => (
        <g key={s.code}>
          <polyline points={s.points.map((p) => `${x(p.x)},${y(p.y)}`).join(' ')} fill="none" stroke={s.color}
            strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          {s.wickets.map((w) => <circle key={w.player} cx={x(w.x)} cy={y(w.y)} r="4.5" fill={s.color} className="ring" />)}
        </g>
      ))}
      {ends.map(({ s, x: ex, y: ey }) => <text key={s.code} translate="no" className="endlabel" x={ex + 7} y={ey + 4}>{s.code}</text>)}
    </Plot>
  );
}

function PerOver({ series, width }) {
  const max = niceMax(Math.max(10, ...series.flatMap((s) => s.overs.map((o) => o.runs + 3 * o.wickets.length))));
  const slot = (width - PAD.left - PAD.right) / oversOf(series);
  const bar = Math.max(2, Math.min(12, (slot - 4) / series.length));
  const y = (runs) => PAD.top + (1 - runs / max) * (H - PAD.top - PAD.bottom);
  const base = y(0);
  return (
    <Plot width={width} label={t('charts.scored')} series={series} slots value={(o) => o.runs}>
      <Axes width={width} max={max} y={y} overs={oversOf(series)} />
      {series.map((s, i) => s.overs.map((o) => {
        const x = PAD.left + (o.over - 1) * slot + (slot - bar * series.length - 2 * (series.length - 1)) / 2 + i * (bar + 2);
        const top = y(o.runs);
        const r = Math.min(4, bar / 2, base - top);
        return (
          <g key={`${s.code}-${o.over}`} opacity={o.live ? 0.55 : 1}>
            <path fill={s.color} d={`M${x},${base}V${top + r}q0,${-r} ${r},${-r}h${bar - 2 * r}q${r},0 ${r},${r}V${base}z`} />
            {o.wickets.map((w, n) => <circle key={w.wicket} cx={x + bar / 2} cy={top - 6 - n * 8} r="3" fill={s.color} className="ring" />)}
          </g>
        );
      }))}
    </Plot>
  );
}

function Compare({ state, balls }) {
  const figures = state.innings.slice(0, 2).map((inn) => {
    const mine = balls.filter((b) => b.run === state.run && b.innings === inn.innings);
    const batters = Object.values(inn.batters);
    return {
      name: inn.battingTeam,
      fours: batters.reduce((n, b) => n + b.fours, 0),
      sixes: batters.reduce((n, b) => n + b.sixes, 0),
      dots: mine.filter((b) => b.legal && b.total === 0).length,
      extras: inn.extras.total,
    };
  });
  const [a, b] = figures;
  return (
    <section className="card">
      <h3>{t(b ? 'charts.head' : 'charts.numbers')}</h3>
      <div className="h2h-teams">
        <span translate="no"><Crest name={a.name} size={28} />{team(a.name).code}</span>
        {b && <span translate="no">{team(b.name).code}<Crest name={b.name} size={28} /></span>}
      </div>
      {/* Dot balls need the balls themselves, which old matches no longer have. */}
      {['fours', 'sixes', ...(balls.length ? ['dots'] : []), 'extras'].map((key) => {
        const max = Math.max(1, a[key], b?.[key] ?? 0);
        return (
          <div className="h2h" key={key}>
            <strong>{a[key]}</strong>
            <span className="h2h-bar left"><i style={{ width: `${(a[key] / max) * 100}%`, background: team(a.name).color }} /></span>
            <span className="h2h-label">{t(`charts.${key}`)}</span>
            <span className="h2h-bar">{b && <i style={{ width: `${(b[key] / max) * 100}%`, background: team(b.name).color }} />}</span>
            <strong>{b ? b[key] : '—'}</strong>
          </div>
        );
      })}
    </section>
  );
}

function Performers({ state }) {
  return (
    <section className="card">
      <h3>{t('charts.top')}</h3>
      <div className="performers">
        {state.innings.slice(0, 2).flatMap((inn) => {
          const bat = Object.values(inn.batters).sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
          const bowl = Object.values(inn.bowlers).sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
          return [
            bat && { key: `b${inn.innings}`, name: bat.name, team: inn.battingTeam, big: bat.runs, small: t('charts.batFigs', { balls: bat.balls, rate: strikeRate(bat) }), role: t('charts.topScore') },
            bowl && { key: `w${inn.innings}`, name: bowl.name, team: inn.bowlingTeam, big: `${bowl.wickets}-${bowl.runs}`, small: t('charts.bowlFigs', { overs: bowl.overs, economy: bowl.economy.toFixed(1) }), role: t('charts.bestBowling') },
          ].filter(Boolean);
        }).map((p) => (
          <article key={p.key} style={{ '--team': team(p.team).color }}>
            <span className="label">{p.role}</span>
            <div translate="no"><Avatar name={p.name} size={30} /><span>{p.name}<small>{team(p.team).code}</small></span></div>
            <strong>{p.big}</strong>
            <small>{p.small}</small>
          </article>
        ))}
      </div>
    </section>
  );
}

export function Insights({ state, balls }) {
  const [ref, width] = useWidth();
  const [table, setTable] = useState(false);
  const series = state?.innings.length ? seriesOf(state) : [];
  const target = state?.innings[1]?.target;

  return (
    <div ref={ref}>
      {!series.length && <Empty Icon={ChartColumn} title={t('charts.empty')}>{t('charts.emptyNote')}</Empty>}
      {series.length > 0 && width > 0 && (
        <>
          <section className="card chart">
            <header>
              <h3>{t('charts.race')}</h3>
              <button type="button" className="btn btn-sm" aria-pressed={table} onClick={() => setTable((t) => !t)}>
                {t(table ? 'charts.showCharts' : 'charts.showTable')}
              </button>
            </header>
            <Legend series={series} />
            {table ? (
              <div className="tablewrap">
                <table>
                  <caption className="sr-only">{t('charts.caption')}</caption>
                  <thead><tr><th scope="col">{t('charts.over')}</th>{series.map((s) => <th scope="col" key={s.code}>{t('charts.total', { team: s.code })}</th>)}</tr></thead>
                  <tbody>
                    {Array.from({ length: Math.max(...series.map((s) => s.overs.length)) }, (_, i) => (
                      <tr key={i}>
                        <th scope="row">{i + 1}</th>
                        {series.map((s) => <td key={s.code}>{s.overs[i] ? `${s.overs[i].runs} (${s.overs[i].total})` : '—'}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <Worm series={series} width={width - 34} target={target} />}
          </section>
          {!table && (
            <section className="card chart">
              <h3>{t('charts.perOver')}</h3>
              <Legend series={series} />
              <PerOver series={series} width={width - 34} />
            </section>
          )}
          <Stands state={state} />
          <Compare state={state} balls={balls} />
          <Performers state={state} />
          <Moments state={state} />
        </>
      )}
    </div>
  );
}
