// Ball-by-ball entry for a match scored by hand. The server checks every entry against the
// laws; this only offers the choices and sends them.
import { useCallback, useEffect, useState } from 'react';
import { ShieldAlert, Undo2 } from 'lucide-react';
import { ballLabel, sidesFor, DISMISSAL_KINDS } from '../../../shared/scorecard.js';
import { t } from '../i18n/index.js';
import { inningsName, resultText } from '../i18n/cricket.js';
import { api } from '../api.js';
import { useApp } from '../lib/app.js';
import { Link } from '../lib/router.jsx';
import { Frame } from '../components/Frame.jsx';
import { Empty } from '../components/ui.jsx';
import { pageTitle } from '../lib/title.js';

const EXTRAS = ['wide', 'noball', 'bye', 'legbye'];
const extraOptions = () => EXTRAS.map((value) => [value, t(`score.${value}`)]);
const kindOptions = () => DISMISSAL_KINDS.map((k) => [k, t(`kind.${k}`)]);
const offOptions = () => [['bat', t('score.offBat')], ['byes', t('score.byes')], ['legbyes', t('score.legbyes')]];
const FIELDED = ['caught', 'stumped', 'runout'];
const POLL_MS = 4000; // another scorer's entries, or a reply that got lost

/** Where the match stands, and whose turn it is to do what. */
function situation({ state, match }) {
  const last = state?.innings.at(-1) ?? null;
  const fresh = !last || last.complete;
  const number = fresh ? (last?.innings ?? 0) + 1 : last.innings;
  const inn = fresh ? null : last;
  const opening = state?.innings[0];
  const pair = opening ? [opening.battingTeam, opening.bowlingTeam] : match.teams;
  const [batting, fielding] = sidesFor(state ?? { innings: [] }, number, pair);
  const over = Math.floor((inn?.legalBalls ?? 0) / 6) + 1;
  const underWay = inn?.overNumber === over;
  const named = state?.nextOver?.innings === number && state.nextOver.over === over ? state.nextOver.bowler : null;
  return { inn, last, number, batting, fielding, over, underWay, bowler: named ?? (underWay ? inn.bowler : null) };
}

const Select = ({ label, value, options, onChange, placeholder = t('score.choose') }) => (
  <label>{label}
    {/* Named explicitly: a wrapping label's text would take in every option. */}
    <select aria-label={label} value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
      <option value="">{placeholder}</option>
      {/* Bare options are names; labelled ones are interface text. */}
      {options.map((o) => (Array.isArray(o) ? <option key={o[0]} value={o[0]}>{o[1]}</option> : <option translate="no" key={o}>{o}</option>))}
    </select>
  </label>
);

const NOTHING = {
  extra: null, noballRuns: 'bat', wicket: false, kind: 'bowled', out: 'striker', fielder: '', allRun: false, swapped: false, picks: {},
};

/** Tap the extra or wicket that applies, then the runs: the tap on runs records the ball. */
function Entry({ card, now, busy, send }) {
  const [form, setForm] = useState(NOTHING);
  const set = (changes) => setForm((f) => ({ ...f, ...changes }));
  const pick = (changes) => setForm((f) => ({ ...f, picks: { ...f.picks, ...changes } }));
  const { inn, number, batting, fielding, bowler } = now;
  const ends = [form.picks.striker || inn?.striker || '', form.picks.nonStriker || inn?.nonStriker || ''];
  // Who faces can differ from what the runs suggest, as after batters cross on a run out.
  const [striker, nonStriker] = form.swapped ? [ends[1], ends[0]] : ends;
  const bowling = form.picks.bowler || bowler || '';
  // In a super over, anyone out in an earlier one sits out.
  const barred = new Set(number > 2 ? card.state.innings.slice(2, number - 1)
    .filter((i) => i.battingTeam === batting).flatMap((i) => i.fallOfWickets.map((w) => w.player)) : []);
  const available = (other) => card.squads[batting].filter((n) => !inn?.batters[n]?.out && !barred.has(n) && n !== other);
  const [first, second] = ends;
  const arriving = inn && (!inn.striker || !inn.nonStriker);

  async function record(runs) {
    const noball = form.extra === 'noball' && form.noballRuns !== 'bat';
    const sent = await send({
      type: 'ball',
      striker: striker || undefined,
      nonStriker: nonStriker || undefined,
      bowler: bowling || undefined,
      runs: noball ? 0 : runs,
      extraType: form.extra,
      ...(noball && { [form.noballRuns]: runs }),
      ...(form.allRun && { boundary: false }),
      ...(form.wicket && {
        wicket: {
          kind: form.kind,
          playerOut: form.out === 'striker' ? striker : nonStriker,
          fielder: FIELDED.includes(form.kind) ? form.fielder : undefined,
        },
      }),
    });
    if (sent) setForm(NOTHING);
  }

  return (
    <section className="card entry" aria-label={t('score.next')}>
      {!inn && (
        <div className="pickrow">
          <Select label={t('score.striker')} value={first} options={available(second)} onChange={(v) => pick({ striker: v })} />
          <Select label={t('score.nonStriker')} value={second} options={available(first)} onChange={(v) => pick({ nonStriker: v })} />
        </div>
      )}
      {arriving && (
        <Select label={t('score.newBatter')} value={form.picks[inn.striker ? 'nonStriker' : 'striker']}
          options={available(inn.striker ?? inn.nonStriker)}
          onChange={(v) => pick({ [inn.striker ? 'nonStriker' : 'striker']: v })} />
      )}
      {inn && (
        <div className="facing">
          <span>{t('score.onStrike')} <strong translate={striker ? 'no' : undefined}>{striker || t('score.arriving')}</strong></span>
          <button type="button" className="btn btn-sm" aria-pressed={form.swapped} onClick={() => set({ swapped: !form.swapped })}>{t('score.swap')}</button>
        </div>
      )}
      {!bowler && (
        <div className="pickrow">
          <Select label={t('score.bowler')} value={bowling} options={card.squads[fielding]} onChange={(v) => pick({ bowler: v })} />
          <button type="button" className="btn btn-primary" disabled={busy || !bowling}
            onClick={() => send({ type: 'over_start', bowler: bowling })}>{t('score.startOver')}</button>
        </div>
      )}

      <div className="toggles" role="group" aria-label={t('score.extraOrWicket')}>
        {extraOptions().map(([value, name]) => (
          <button key={value} type="button" className="btn" aria-pressed={form.extra === value}
            onClick={() => set({ extra: form.extra === value ? null : value })}>{name}</button>
        ))}
        <button type="button" className="btn btn-danger" aria-pressed={form.wicket} onClick={() => set({ wicket: !form.wicket })}>{t('score.wicket')}</button>
      </div>

      {form.extra === 'noball' && (
        <Select label={t('score.noballRuns')} value={form.noballRuns} placeholder={t('score.offBat')} onChange={(v) => set({ noballRuns: v || 'bat' })}
          options={offOptions()} />
      )}
      {form.wicket && (
        <div className="pickrow">
          <Select label={t('score.howOut')} value={form.kind} options={kindOptions()} onChange={(v) => set({ kind: v || 'bowled' })} />
          <Select label={t('score.who')} value={form.out} onChange={(v) => set({ out: v || 'striker' })}
            options={[['striker', striker || t('score.striker')], ['non', nonStriker || t('score.nonStriker')]]} />
          {FIELDED.includes(form.kind) && (
            <Select label={t('score.fielder')} value={form.fielder} options={card.squads[fielding]} onChange={(v) => set({ fielder: v })} />
          )}
        </div>
      )}

      <div className="runpad" role="group" aria-label={t('score.runs')}>
        {[0, 1, 2, 3, 4, 5, 6].map((n) => (
          <button key={n} type="button" className="btn" disabled={busy} aria-label={t('score.record', { runs: n })} onClick={() => record(n)}>{n}</button>
        ))}
      </div>
      <label className="check"><input type="checkbox" checked={form.allRun} onChange={(e) => set({ allRun: e.target.checked })} /> {t('score.allRun')}</label>
      <p className="hint">{t('score.batting', { innings: inningsName(number), team: batting })}</p>
    </section>
  );
}

/** Retirements, penalties, rain and abandonment. */
function Other({ card, now, busy, send }) {
  const [form, setForm] = useState({ player: '', kind: 'hurt', overs: '', target: '', bowler: '' });
  const set = (changes) => setForm((f) => ({ ...f, ...changes }));
  const { inn, batting, fielding, underWay, bowler } = now;
  const crease = inn ? [inn.striker, inn.nonStriker].filter(Boolean) : [];
  const toCome = inn ? card.squads[batting].filter((n) => !inn.batters[n]) : [];
  return (
    <details className="card other">
      <summary>{t('score.more')}</summary>
      {underWay && (
        <div className="pickrow">
          <Select label={t('score.replacement')} value={form.bowler} options={card.squads[fielding].filter((n) => n !== bowler)}
            onChange={(v) => set({ bowler: v })} />
          <button type="button" className="btn" disabled={busy || !form.bowler}
            onClick={() => send({ type: 'over_start', bowler: form.bowler })}>{t('score.changeBowler')}</button>
        </div>
      )}
      {inn && (
        <div className="pickrow">
          <Select label={t('score.retiring')} value={form.player} options={form.kind === 'timedout' ? toCome : crease} onChange={(v) => set({ player: v })} />
          <Select label={t('score.how')} value={form.kind} onChange={(v) => set({ kind: v || 'hurt', player: '' })}
            options={[['hurt', t('score.hurt')], ['out', t('score.retiredOut')], ['timedout', t('score.timedOut')]]} />
          <button type="button" className="btn" disabled={busy || !form.player}
            onClick={() => send({ type: 'retire', player: form.player, kind: form.kind })}>{t('score.retire')}</button>
        </div>
      )}
      <div className="pickrow">
        <label>{t('score.newOvers')}<input type="number" inputMode="numeric" min="1" max="50" value={form.overs} onChange={(e) => set({ overs: e.target.value })} /></label>
        <label>{t('score.newTarget')}<input type="number" inputMode="numeric" min="1" value={form.target} onChange={(e) => set({ target: e.target.value })} /></label>
        <button type="button" className="btn" disabled={busy || !form.overs}
          onClick={() => send({ type: 'revise', maxOvers: Number(form.overs), ...(form.target && { target: Number(form.target) }) })}>{t('score.changeOvers')}</button>
      </div>
      <p className="hint">{t('score.dls')}</p>
      <div className="pickrow">
        {inn && <button type="button" className="btn" disabled={busy} onClick={() => send({ type: 'penalty', runs: 5 })}>{t('score.penalty')}</button>}
        <button type="button" className="btn btn-danger" disabled={busy}
          onClick={() => window.confirm(t('score.abandonAsk')) && send({ type: 'status', status: 'abandoned' })}>{t('score.abandon')}</button>
      </div>
    </details>
  );
}

const describe = (e) => {
  if (e.type === 'ball') return `${t('feed.to', { bowler: e.bowler, striker: e.striker })}: ${ballLabel(e)}`;
  if (e.type === 'over_start') return t('score.overEntry', { over: e.over, name: e.bowler });
  if (e.type === 'retire') {
    return t({ hurt: 'score.retiredHurt', out: 'score.retiredOutEntry', timedout: 'score.timedOutEntry' }[e.kind], { name: e.player });
  }
  if (e.type === 'penalty') return t('score.penaltyEntry', { runs: e.runs });
  if (e.type === 'revise') return t(e.target ? 'score.reducedTarget' : 'score.reduced', { overs: e.maxOvers, target: e.target });
  return t('result.abandoned');
};

/** Changing a ball already entered. */
function Fix({ ball, fielding, busy, onSave, onRemove, onCancel }) {
  const offNoBall = ball.breakdown?.bye ? 'byes' : ball.breakdown?.legbye ? 'legbyes' : 'bat';
  const [form, setForm] = useState({
    extra: ball.extraType ?? '',
    off: offNoBall,
    runs: ball.extraType === 'wide' ? ball.extras - 1 : ball.extraType === 'bye' || ball.extraType === 'legbye' ? ball.extras
      : offNoBall === 'byes' ? ball.breakdown.bye : offNoBall === 'legbyes' ? ball.breakdown.legbye : ball.runs,
    kind: ball.wicket?.kind ?? '',
    out: ball.wicket?.playerOut ?? ball.striker,
    fielder: ball.wicket?.fielder ?? '',
  });
  const set = (changes) => setForm((f) => ({ ...f, ...changes }));
  function save(event) {
    event.preventDefault();
    onSave({
      type: 'ball',
      striker: ball.striker,
      nonStriker: ball.nonStriker,
      bowler: ball.bowler,
      runs: Number(form.runs),
      extraType: form.extra || null,
      ...(form.extra === 'noball' && form.off !== 'bat' && { runs: 0, [form.off]: Number(form.runs) }),
      ...(ball.boundary === false && { boundary: false }),
      ...(form.kind && { wicket: { kind: form.kind, playerOut: form.out, fielder: form.fielder || undefined } }),
    });
  }
  return (
    <form className="fix" aria-label={t('score.fix')} onSubmit={save}>
      <div className="pickrow">
        <Select label={t('score.runs')} value={String(form.runs)} options={['0', '1', '2', '3', '4', '5', '6']} onChange={(v) => set({ runs: v || 0 })} />
        <Select label={t('score.extra')} value={form.extra} placeholder={t('score.noExtra')} options={extraOptions()} onChange={(v) => set({ extra: v })} />
        {form.extra === 'noball' && (
          <Select label={t('score.runsWere')} value={form.off} placeholder={t('score.offBat')} onChange={(v) => set({ off: v || 'bat' })}
            options={offOptions()} />
        )}
        <Select label={t('score.dismissal')} value={form.kind} placeholder={t('score.notOut')} options={kindOptions()} onChange={(v) => set({ kind: v })} />
        {form.kind && <Select label={t('score.batterOut')} value={form.out} options={[ball.striker, ball.nonStriker]} onChange={(v) => set({ out: v || ball.striker })} />}
        {FIELDED.includes(form.kind) && <Select label={t('score.fielder')} value={form.fielder} options={fielding} onChange={(v) => set({ fielder: v })} />}
      </div>
      <div className="pickrow">
        <button type="submit" className="btn btn-primary" disabled={busy}>{t('score.save')}</button>
        <button type="button" className="btn btn-danger" disabled={busy} onClick={onRemove}>{t('score.remove')}</button>
        <button type="button" className="btn" onClick={onCancel}>{t('common.cancel')}</button>
      </div>
    </form>
  );
}

function Console({ id }) {
  const [card, setCard] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(null);
  const [all, setAll] = useState(false);

  const load = useCallback(() => api(`/matches/${id}/scorecard`).then(setCard, (e) => setError(e.message)), [id]);
  useEffect(() => {
    load();
    const timer = setInterval(() => document.visibilityState === 'visible' && load(), POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  async function post(path, body) {
    setBusy(true);
    setError('');
    try {
      await api(`/matches/${id}/${path}`, { body: { expectedSeq: card.lastSeq, ...body } });
      await load();
      return true;
    } catch (e) {
      setError(e.message);
      await load(); // most likely someone else got there first
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (!card) return error ? <p className="error" role="alert">{error}</p> : <div className="skeleton" role="status" aria-label={t('common.loading')}><div className="bone" /></div>;
  if (!card.squads) return <Empty title={t('score.notByHand')} />;
  if (card.match.status === 'scheduled') {
    return <Empty title={t('score.notStarted')} action={<Link className="btn btn-primary" to="/admin">{t('score.takeToss')}</Link>} />;
  }

  const now = situation(card);
  const { state, match } = card;
  const log = [...card.recentBalls, ...card.entries].sort((a, b) => a.seq - b.seq);
  const over = state?.complete;
  const shown = now.last;
  const send = (body) => post('events', body);
  const correct = async (target, replacement) => {
    if (await post('corrections', { target, replacement })) setEditing(null);
  };

  return (
    <>
      <header className="page-head">
        <h1 className="page-title" translate="no">{match.name}</h1>
        <Link className="btn btn-sm" to={`/matches/${id}`}>{t('score.matchPage')}</Link>
      </header>
      <section className="card scoreline" aria-label={t('score.current')}>
        {shown ? (
          <>
            <p><strong>{shown.runs}/{shown.wickets}</strong> <span><span translate="no">{shown.battingTeam}</span> · {t('hero.ov', { overs: shown.overs })}{shown.target ? ` · ${t('score.target', { target: shown.target })}` : ''}</span></p>
            {!shown.complete && (
              <p className="hint">
                <span translate="no">{[shown.striker && `${shown.striker}*`, shown.nonStriker].filter(Boolean).join(' · ')}</span>
                {now.bowler && ` — ${t('score.bowling', { name: now.bowler })}`} · <span translate="no">{shown.thisOver.join(' ')}</span>
              </p>
            )}
          </>
        ) : <p className="hint">{t('score.noBall')}</p>}
        {state?.innings.at(-1)?.freeHit && <p className="tag tag-near">{t('score.freeHit')}</p>}
        {state?.result && <p className="matchcard-result">{resultText(state)}</p>}
      </section>

      {error && <p className="error" role="alert">{error}</p>}
      {!over && <Entry card={card} now={now} busy={busy} send={send} />}
      <button type="button" className="btn wide" disabled={busy || !log.length} onClick={() => correct(log.at(-1).seq, null)}>
        <Undo2 size={16} aria-hidden="true" /> {t('score.undo')}
      </button>
      {!over && <Other card={card} now={now} busy={busy} send={send} />}

      <section className="page-section" aria-label={t('score.entries')}>
        <h2>{t('score.entries')}</h2>
        <ul className="rows card log">
          {(all ? log.slice() : log.slice(-12)).reverse().map((e) => (
            <li key={e.seq}>
              <div className="logline">
                <span>{e.type === 'ball' && <small>{e.over - 1}.{e.ball} </small>}{describe(e)}</span>
                {e.type === 'ball' && (
                  <button type="button" className="btn btn-sm" aria-expanded={editing === e.seq}
                    aria-label={t('score.correctLabel', { bowler: e.bowler, striker: e.striker, label: ballLabel(e) })}
                    onClick={() => setEditing(editing === e.seq ? null : e.seq)}>{t('score.correct')}</button>
                )}
              </div>
              {editing === e.seq && (
                <Fix ball={e} fielding={card.squads[e.bowlingTeam]} busy={busy} onSave={(replacement) => correct(e.seq, replacement)}
                  onRemove={() => correct(e.seq, null)} onCancel={() => setEditing(null)} />
              )}
            </li>
          ))}
        </ul>
        {log.length > 12 && (
          <button type="button" className="btn wide" onClick={() => setAll((a) => !a)}>
            {all ? t('score.recentOnly') : t('score.showAll', { count: log.length })}
          </button>
        )}
      </section>
    </>
  );
}

export function ScorePage({ id }) {
  const { session } = useApp();
  useEffect(() => { document.title = pageTitle(t('score.title')); });
  return (
    <Frame subtitle={t('score.title')} className="page scorer">
      {session?.user.role === 'admin'
        ? <Console id={id} />
        : <Empty Icon={ShieldAlert} title={t('admin.only')}>{t('score.only')}</Empty>}
    </Frame>
  );
}
