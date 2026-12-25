import { useEffect, useState } from 'react';
import { Bell, BellRing } from 'lucide-react';
import { api } from '../api.js';
import { useMatchApi } from '../lib/match.js';
import { getLanguage, t } from '../i18n/index.js';
import { Dialog } from './Dialog.jsx';

const supported = 'serviceWorker' in navigator && 'PushManager' in globalThis;
const EVENTS = ['wicket', 'break', 'result', 'start'];
const DEFAULTS = { events: ['wicket'], teams: [], followMatch: true, quiet: null };

const decodeKey = (key) =>
  Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const toTime = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const toMinutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

function Choices({ saved, teams, busy, onSave, onOff }) {
  const [form, setForm] = useState(() => ({
    events: saved.events, teams: saved.teams, followMatch: saved.followMatch, quiet: Boolean(saved.quiet),
    from: toTime(saved.quiet?.from ?? 22 * 60), to: toTime(saved.quiet?.to ?? 7 * 60),
  }));
  const set = (changes) => setForm((f) => ({ ...f, ...changes }));
  const flip = (list, value) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);

  function save(event) {
    event.preventDefault();
    onSave({
      events: form.events,
      teams: form.teams,
      followMatch: form.followMatch,
      quiet: form.quiet
        ? { from: toMinutes(form.from), to: toMinutes(form.to), tz: Intl.DateTimeFormat().resolvedOptions().timeZone }
        : null,
    });
  }
  const box = (label, checked, onChange, props) => (
    <label className="check" {...props}><input type="checkbox" checked={checked} onChange={onChange} /> {label}</label>
  );

  return (
    <form onSubmit={save}>
      <fieldset>
        <legend>{t('alerts.tell')}</legend>
        {EVENTS.map((e) => <div key={e}>{box(t(`alerts.${e}`), form.events.includes(e), () => set({ events: flip(form.events, e) }))}</div>)}
      </fieldset>
      <fieldset>
        <legend>{t('alerts.which')}</legend>
        {box(t('alerts.thisMatch'), form.followMatch, () => set({ followMatch: !form.followMatch }))}
        <p className="hint">{t('alerts.teams')}</p>
        {teams.map((team) => (
          <div key={team.id} translate="no">{box(team.name, form.teams.includes(team.id), () => set({ teams: flip(form.teams, team.id) }))}</div>
        ))}
      </fieldset>
      <fieldset>
        <legend>{t('alerts.quiet')}</legend>
        {box(t('alerts.quietOn'), form.quiet, () => set({ quiet: !form.quiet }))}
        {form.quiet && (
          <div className="times">
            <label>{t('alerts.from')}<input type="time" required value={form.from} onChange={(e) => set({ from: e.target.value })} /></label>
            <label>{t('alerts.to')}<input type="time" required value={form.to} onChange={(e) => set({ to: e.target.value })} /></label>
          </div>
        )}
      </fieldset>
      <button type="submit" className="btn btn-primary wide" disabled={busy || !form.events.length}>{t('alerts.save')}</button>
      {onOff && <button type="button" className="link" disabled={busy} onClick={onOff}>{t('alerts.off')}</button>}
    </form>
  );
}

/** Opt-in alerts. `open` is false where there will be no more wickets; then they can only be changed. */
export function Alerts({ notify, open = true }) {
  const matchApi = useMatchApi();
  const [sub, setSub] = useState(null);
  const [showing, setShowing] = useState(false);
  const [saved, setSaved] = useState(null); // the choices as the server has them
  const [teams, setTeams] = useState([]);
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (supported) navigator.serviceWorker.ready.then((r) => r.pushManager.getSubscription()).then(setSub);
  }, []);

  if (!supported || (!open && !sub)) return null;

  async function show() {
    setShowing(true);
    setSaved(null);
    setMessage(null);
    try {
      setTeams((await api('/teams')).teams);
      setSaved(sub ? await matchApi('/push/preferences', { body: sub.toJSON() }).catch(() => DEFAULTS) : DEFAULTS);
    } catch (e) {
      setMessage({ text: e.message, bad: true });
    }
  }

  async function run(work) {
    setBusy(true);
    setMessage(null);
    try {
      await work();
    } catch (e) {
      setMessage({ text: e.message, bad: true });
    } finally {
      setBusy(false);
    }
  }

  const save = (choices) => run(async () => {
    const registration = await navigator.serviceWorker.ready;
    let current = sub;
    if (!current) {
      if ((await Notification.requestPermission()) !== 'granted') throw new Error(t('alerts.blocked'));
      const { publicKey } = await matchApi('/push-key');
      current = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: decodeKey(publicKey) });
    }
    await matchApi('/push', { body: { ...current.toJSON(), ...choices, lang: getLanguage() === 'hi' ? 'hi' : 'en' } });
    setSub(current);
    setSaved(choices);
    setMessage({ text: t('alerts.saved') });
  });

  const off = () => run(async () => {
    await matchApi('/push', { method: 'DELETE', body: sub.toJSON() });
    await sub.unsubscribe();
    setSub(null);
    setShowing(false);
    notify(t('alerts.turnedOff'));
  });

  return (
    <>
      <button type="button" className="icon-btn" onClick={show} aria-pressed={Boolean(sub)} aria-label={t('alerts.label')}
        title={t(sub ? 'alerts.on' : 'alerts.get')}>
        {sub ? <BellRing size={19} aria-hidden="true" /> : <Bell size={19} aria-hidden="true" />}
      </button>
      <Dialog open={showing} onClose={() => setShowing(false)} labelledBy="alerts-title">
        <h2 id="alerts-title">{t('alerts.title')}</h2>
        {message && <p className={message.bad ? 'error' : 'note'} role={message.bad ? 'alert' : 'status'}>{message.text}</p>}
        {showing && saved && open && <Choices saved={saved} teams={teams} busy={busy} onSave={save} onOff={sub ? off : null} />}
        {showing && saved && !open && <button type="button" className="btn wide" disabled={busy} onClick={off}>{t('alerts.off')}</button>}
      </Dialog>
    </>
  );
}
