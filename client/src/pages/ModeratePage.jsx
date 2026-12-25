// The moderators' queue and slow mode. The server checks the role on every call.
import { useEffect, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../lib/app.js';
import { Frame } from '../components/Frame.jsx';
import { Empty } from '../components/ui.jsx';
import { Loaded, useResource } from '../lib/resource.jsx';
import { t } from '../i18n/index.js';
import { pageTitle } from '../lib/title.js';

const SECONDS = [0, 5, 10, 30, 60];
const PLAYING = ['live', 'innings_break', 'upcoming'];

function Report({ report, act }) {
  const { message, author } = report;
  const staff = author.role !== 'fan';
  const user = `/moderation/users/${author.id}`;
  return (
    <article className="card report">
      <p className="hint">
        <strong translate="no">{author.name}</strong> · {t('mod.reports', { count: report.count })} ·{' '}
        {report.reasons.map((r) => t(`reason.${r}`)).join(', ')}
      </p>
      <p className="reported" translate="no">{message.text}</p>
      {message.removed && <p className="hint">{t('mod.removed')}</p>}
      <div className="pickrow">
        {!message.removed && (
          <button type="button" className="btn btn-danger" onClick={() => act(`/matches/${message.matchId}/chat/${message.id}`, { method: 'DELETE' })}>
            {t('mod.remove')}
          </button>
        )}
        <button type="button" className="btn" onClick={() => act(`/moderation/reports/${message.id}/dismiss`, { method: 'POST' })}>{t('mod.dismiss')}</button>
        {!staff && (author.muted
          ? <button type="button" className="btn" onClick={() => act(`${user}/mute`, { method: 'DELETE' })}>{t('mod.unmute')}</button>
          : <button type="button" className="btn" onClick={() => act(`${user}/mute`, { body: { minutes: 60 } })}>{t('mod.mute')}</button>)}
        {!staff && (author.banned
          ? <button type="button" className="btn" onClick={() => act(`${user}/ban`, { method: 'DELETE' })}>{t('mod.unban')}</button>
          : <button type="button" className="btn" onClick={() => act(`${user}/ban`, { body: { hours: 24 } })}>{t('mod.banDay')}</button>)}
      </div>
      {staff && <p className="hint">{t('mod.staff')}</p>}
    </article>
  );
}

function SlowMode({ match }) {
  const [seconds, setSeconds] = useState(0);
  const [message, setMessage] = useState('');
  useEffect(() => {
    api(`/matches/${match.id}/chat`).then((page) => setSeconds(page.slowSeconds), () => {});
  }, [match.id]);
  async function change(event) {
    const value = Number(event.target.value);
    setMessage('');
    try {
      await api(`/moderation/matches/${match.id}/slow`, { method: 'PUT', body: { seconds: value } });
      setSeconds(value);
      setMessage(t('mod.saved'));
    } catch (e) {
      setMessage(e.message);
    }
  }
  return (
    <li>
      <span translate="no">{match.name}</span>
      {message && <span className="hint" role="status">{message}</span>}
      <select aria-label={t('mod.slowFor', { name: match.name })} value={seconds} onChange={change}>
        {SECONDS.map((s) => <option key={s} value={s}>{s ? t('mod.seconds', { seconds: s }) : t('mod.off')}</option>)}
      </select>
    </li>
  );
}

function Queue() {
  const reports = useResource('/moderation/reports');
  const matches = useResource('/matches');
  const [error, setError] = useState('');
  const act = async (path, options) => {
    setError('');
    try {
      await api(path, options);
    } catch (e) {
      setError(e.message);
    }
    reports.reload();
  };
  return (
    <>
      <section className="page-section" aria-label={t('mod.queue')}>
        <h2>{t('mod.queue')}</h2>
        {error && <p className="error" role="alert">{error}</p>}
        <Loaded resource={reports} missing={t('mod.empty')}>
          {(data) => (data.reports.length
            ? data.reports.map((r) => <Report key={r.message.id} report={r} act={act} />)
            : <p className="hint card">{t('mod.empty')}</p>)}
        </Loaded>
      </section>
      <section className="page-section" aria-label={t('mod.slow')}>
        <h2>{t('mod.slow')}</h2>
        <ul className="rows card">
          {(matches.data?.matches ?? []).filter((m) => PLAYING.includes(m.status)).map((m) => <SlowMode key={m.id} match={m} />)}
        </ul>
      </section>
    </>
  );
}

export function ModeratePage() {
  const { session } = useApp();
  useEffect(() => { document.title = pageTitle(t('mod.title')); });
  return (
    <Frame subtitle={t('mod.title')} className="page">
      <header className="page-head"><h1 className="page-title">{t('mod.title')}</h1></header>
      {['moderator', 'admin'].includes(session?.user.role)
        ? <Queue />
        : <Empty Icon={ShieldAlert} title={t('mod.only')} />}
    </Frame>
  );
}
