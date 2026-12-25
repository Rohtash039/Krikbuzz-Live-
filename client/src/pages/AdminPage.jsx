// Everything an admin sets up. The server checks the role on every call; this is only forms.
import { useEffect, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../lib/app.js';
import { Frame } from '../components/Frame.jsx';
import { Empty } from '../components/ui.jsx';
import { Link } from '../lib/router.jsx';
import { useResource } from '../lib/resource.jsx';
import { t } from '../i18n/index.js';
import { pageTitle } from '../lib/title.js';

const values = (form) => Object.fromEntries(new FormData(form));

/** A form that sends itself, says what happened, and clears on success. */
function AdminForm({ name, action, done, onDone = undefined, send, children }) {
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    const form = event.target;
    setBusy(true);
    setMessage(null);
    try {
      await send(values(form));
      form.reset();
      setMessage({ text: done });
      onDone?.();
    } catch (e) {
      setMessage({ text: e.message, bad: true });
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="card admin-form" aria-label={name} onSubmit={submit}>
      <h3>{name}</h3>
      {children}
      {message && <p className={message.bad ? 'error' : 'note'} role={message.bad ? 'alert' : 'status'}>{message.text}</p>}
      <button type="submit" className="btn btn-primary" disabled={busy}>{action}</button>
    </form>
  );
}

const TeamSelect = ({ name, label, teams, ...props }) => (
  <label>{label}
    <select name={name} required {...props}>
      <option value="">{t('admin.chooseTeam')}</option>
      {teams.map((x) => <option translate="no" key={x.id} value={x.id}>{x.name}</option>)}
    </select>
  </label>
);

/** Toss and playing elevens for one scheduled match. */
function Start({ match, teams, onDone }) {
  const [squads, setSquads] = useState(null);
  const [error, setError] = useState('');
  const sides = match.teams.map((name) => teams.find((x) => x.name === name));

  async function open() {
    try {
      const loaded = await Promise.all(sides.map((x) => api(`/teams/${x.id}`)));
      setSquads(loaded.map((s) => s.players));
    } catch (e) {
      setError(e.message);
    }
  }
  async function start(event) {
    event.preventDefault();
    const form = new FormData(event.target);
    try {
      await api(`/admin/matches/${match.id}`, {
        method: 'PATCH',
        body: {
          action: 'start',
          battingFirst: Number(form.get('battingFirst')),
          xiA: form.getAll(`xi-${sides[0].id}`).map(Number),
          xiB: form.getAll(`xi-${sides[1].id}`).map(Number),
        },
      });
      onDone();
    } catch (e) {
      setError(e.message);
    }
  }

  if (!squads) {
    return (
      <>
        <button type="button" className="btn" onClick={open}>{t('admin.toss')}</button>
        {error && <p className="error" role="alert">{error}</p>}
      </>
    );
  }
  return (
    <form onSubmit={start}>
      <label>{t('admin.battingFirst')}
        <select name="battingFirst">{sides.map((x) => <option translate="no" key={x.id} value={x.id}>{x.name}</option>)}</select>
      </label>
      <div className="xi">
        {sides.map((team, side) => (
          <fieldset key={team.id}>
            <legend>{t('admin.choose11', { team: team.name })}</legend>
            {squads[side].map((p, i) => (
              <label key={p.id} translate="no"><input type="checkbox" name={`xi-${team.id}`} value={p.id} defaultChecked={i < 11} /> {p.name}</label>
            ))}
          </fieldset>
        ))}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" className="btn btn-primary">{t('admin.start')}</button>
    </form>
  );
}

function Matches({ teams, version }) {
  const resource = useResource(`/matches?v=${version}`);
  const list = (resource.data?.matches ?? []).filter((m) => m.status === 'scheduled' || (m.source && m.source !== 'simulator'));
  if (!list.length) return <p className="hint card">{t('admin.noMatches')}</p>;
  return (
    <div className="cards">
      {list.map((m) => (
        <article className="card" key={m.id}>
          <h3 translate="no">{m.name}</h3>
          <p className="hint">
            {m.venue && <><span translate="no">{m.venue}</span> · </>}
            {t(m.status === 'scheduled' ? 'admin.scheduled' : 'admin.underway')}
          </p>
          {m.status === 'scheduled'
            ? teams.length > 0 && <Start match={m} teams={teams} onDone={resource.reload} />
            : <Link className="btn btn-primary" to={`/admin/score/${m.id}`}>{t('admin.score')}</Link>}
        </article>
      ))}
    </div>
  );
}

const ROLES = ['fan', 'moderator', 'admin'];

function Users() {
  const [users, setUsers] = useState(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const search = async (text) => {
    setError('');
    try {
      setUsers((await api(`/admin/users?q=${encodeURIComponent(text)}`)).users);
    } catch (e) {
      setError(e.message);
    }
  };
  const change = async (path, options) => {
    try {
      await api(path, options);
      await search(query);
    } catch (e) {
      setError(e.message);
    }
  };
  return (
    <section className="page-section" aria-label={t('admin.users')}>
      <h2>{t('admin.users')}</h2>
      <form className="searchrow" onSubmit={(e) => { e.preventDefault(); search(query); }}>
        <label>{t('admin.find')}<input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('admin.findHint')} /></label>
        <button type="submit" className="btn">{t('common.search')}</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {users && (users.length ? (
        <div className="tablewrap card">
          <table>
            <thead><tr><th scope="col">{t('admin.user')}</th><th scope="col">{t('admin.role')}</th><th scope="col">{t('admin.access')}</th></tr></thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <th scope="row" translate="no">{u.name}<small>{u.email}</small></th>
                  <td>
                    <select aria-label={t('admin.roleOf', { name: u.name })} value={u.role}
                      onChange={(e) => change(`/admin/users/${u.id}/role`, { body: { role: e.target.value } })}>
                      {ROLES.map((r) => <option key={r} value={r}>{t(`role.${r}`)}</option>)}
                    </select>
                  </td>
                  <td>
                    {u.bannedUntil
                      ? <button type="button" className="btn btn-sm" onClick={() => change(`/admin/users/${u.id}/ban`, { method: 'DELETE' })}>{t('admin.liftBan')}</button>
                      : <button type="button" className="btn btn-sm btn-danger" onClick={() => change(`/admin/users/${u.id}/ban`, { method: 'POST', body: { hours: 24 } })}>{t('admin.banDay')}</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="hint card">{t('admin.nobody')}</p>)}
    </section>
  );
}

function Setup() {
  const teamList = useResource('/teams');
  const tournamentList = useResource('/tournaments');
  const [version, setVersion] = useState(0);
  const teams = teamList.data?.teams ?? [];
  return (
    <>
      <section className="page-section" aria-label={t('admin.matches')}>
        <h2>{t('admin.matches')}</h2>
        <Matches teams={teams} version={version} />
      </section>
      <div className="cards">
        <AdminForm name={t('admin.newMatch')} action={t('admin.createMatch')} done={t('admin.matchCreated')} onDone={() => setVersion((v) => v + 1)}
          send={({ teamAId, teamBId, maxOvers, venue, startsAt, tournamentId, source }) => api('/admin/matches', {
            body: {
              teamAId: Number(teamAId), teamBId: Number(teamBId), maxOvers: Number(maxOvers), source,
              venue: venue || null, startsAt: startsAt ? new Date(startsAt).toISOString() : null,
              tournamentId: tournamentId ? Number(tournamentId) : null,
            },
          })}>
          <TeamSelect name="teamAId" label={t('admin.firstTeam')} teams={teams} />
          <TeamSelect name="teamBId" label={t('admin.secondTeam')} teams={teams} />
          <label>{t('admin.overs')}<input name="maxOvers" type="number" min="1" max="50" defaultValue="20" required /></label>
          <label>{t('admin.venue')}<input name="venue" maxLength={80} /></label>
          <label>{t('admin.starts')}<input name="startsAt" type="datetime-local" /></label>
          <label>{t('admin.tournament')}
            <select name="tournamentId">
              <option value="">{t('admin.noTournament')}</option>
              {(tournamentList.data?.tournaments ?? []).filter((x) => !x.season).map((x) => <option translate="no" key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
          <label>{t('admin.scoredBy')}
            <select name="source">
              <option value="manual">{t('admin.byHand')}</option>
              <option value="simulator">{t('admin.bySimulator')}</option>
              <option value="provider">{t('admin.byProvider')}</option>
            </select>
          </label>
        </AdminForm>
        <AdminForm name={t('admin.addPlayer')} action={t('admin.addPlayerButton')} done={t('admin.playerAdded')}
          send={({ teamId, name }) => api('/admin/players', { body: { teamId: Number(teamId), name } })}>
          <TeamSelect name="teamId" label={t('admin.team')} teams={teams} />
          <label>{t('admin.playerName')}<input name="name" required maxLength={40} /></label>
        </AdminForm>
        <AdminForm name={t('admin.addTeam')} action={t('admin.addTeamButton')} done={t('admin.teamAdded')} onDone={teamList.reload}
          send={(body) => api('/admin/teams', { body })}>
          <label>{t('admin.teamName')}<input name="name" required maxLength={40} /></label>
          <label>{t('admin.code')}<input name="code" required maxLength={4} /></label>
          <label>{t('admin.colour')}<input name="color" type="color" defaultValue="#2b8fe8" /></label>
        </AdminForm>
        <AdminForm name={t('admin.addTournament')} action={t('admin.addTournamentButton')} done={t('admin.tournamentAdded')} onDone={tournamentList.reload}
          send={(body) => api('/admin/tournaments', { body })}>
          <label>{t('admin.tournamentName')}<input name="name" required maxLength={60} /></label>
        </AdminForm>
      </div>
      <Users />
    </>
  );
}

export function AdminPage() {
  const { session } = useApp();
  useEffect(() => { document.title = pageTitle(t('admin.title')); });
  return (
    <Frame subtitle={t('admin.title')} className="page">
      <header className="page-head"><h1 className="page-title">{t('admin.title')}</h1></header>
      {session?.user.role === 'admin'
        ? <Setup />
        : <Empty Icon={ShieldAlert} title={t('admin.only')}>{t('admin.onlyNote')}</Empty>}
    </Frame>
  );
}
