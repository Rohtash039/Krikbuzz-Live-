// Everything an admin sets up. The server checks the role on every call; this is only forms.
import { useEffect, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../lib/app.js';
import { Frame } from '../components/Frame.jsx';
import { Empty } from '../components/ui.jsx';
import { Link } from '../lib/router.jsx';
import { useResource } from '../lib/resource.jsx';

const values = (form) => Object.fromEntries(new FormData(form));

/** A form that sends itself, says what happened, and clears on success. */
function AdminForm({ name, action, done, onDone, send, children }) {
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
      <option value="">Choose a team</option>
      {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
    </select>
  </label>
);

/** Toss and playing elevens for one scheduled match. */
function Start({ match, teams, onDone }) {
  const [squads, setSquads] = useState(null);
  const [error, setError] = useState('');
  const sides = match.teams.map((name) => teams.find((t) => t.name === name));

  async function open() {
    try {
      const loaded = await Promise.all(sides.map((t) => api(`/teams/${t.id}`)));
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
        <button type="button" className="btn" onClick={open}>Toss and teams</button>
        {error && <p className="error" role="alert">{error}</p>}
      </>
    );
  }
  return (
    <form onSubmit={start}>
      <label>Batting first
        <select name="battingFirst">{sides.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
      </label>
      <div className="xi">
        {sides.map((team, side) => (
          <fieldset key={team.id}>
            <legend>{team.name}: choose 11</legend>
            {squads[side].map((p, i) => (
              <label key={p.id}><input type="checkbox" name={`xi-${team.id}`} value={p.id} defaultChecked={i < 11} /> {p.name}</label>
            ))}
          </fieldset>
        ))}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" className="btn btn-primary">Start the match</button>
    </form>
  );
}

function Matches({ teams, version }) {
  const resource = useResource(`/matches?v=${version}`);
  const list = (resource.data?.matches ?? []).filter((m) => m.status === 'scheduled' || (m.source && m.source !== 'simulator'));
  if (!list.length) return <p className="hint card">No matches waiting. Create one below.</p>;
  return (
    <div className="cards">
      {list.map((m) => (
        <article className="card" key={m.id}>
          <h3>{m.name}</h3>
          <p className="hint">{[m.venue, m.status === 'scheduled' ? 'Scheduled' : 'Under way'].filter(Boolean).join(' · ')}</p>
          {m.status === 'scheduled'
            ? teams.length > 0 && <Start match={m} teams={teams} onDone={resource.reload} />
            : <Link className="btn btn-primary" to={`/admin/score/${m.id}`}>Score this match</Link>}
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
    <section className="page-section" aria-label="Users">
      <h2>Users</h2>
      <form className="searchrow" onSubmit={(e) => { e.preventDefault(); search(query); }}>
        <label>Find a user<input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name or email" /></label>
        <button type="submit" className="btn">Search</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {users && (users.length ? (
        <div className="tablewrap card">
          <table>
            <thead><tr><th scope="col">User</th><th scope="col">Role</th><th scope="col">Access</th></tr></thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <th scope="row">{u.name}<small>{u.email}</small></th>
                  <td>
                    <select aria-label={`Role of ${u.name}`} value={u.role}
                      onChange={(e) => change(`/admin/users/${u.id}/role`, { body: { role: e.target.value } })}>
                      {ROLES.map((r) => <option key={r}>{r}</option>)}
                    </select>
                  </td>
                  <td>
                    {u.bannedUntil
                      ? <button type="button" className="btn btn-sm" onClick={() => change(`/admin/users/${u.id}/ban`, { method: 'DELETE' })}>Lift ban</button>
                      : <button type="button" className="btn btn-sm btn-danger" onClick={() => change(`/admin/users/${u.id}/ban`, { method: 'POST', body: { hours: 24 } })}>Ban for a day</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="hint card">Nobody matches that.</p>)}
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
      <section className="page-section" aria-label="Matches">
        <h2>Matches</h2>
        <Matches teams={teams} version={version} />
      </section>
      <div className="cards">
        <AdminForm name="New match" action="Create match" done="Match created" onDone={() => setVersion((v) => v + 1)}
          send={({ teamAId, teamBId, maxOvers, venue, startsAt, tournamentId, source }) => api('/admin/matches', {
            body: {
              teamAId: Number(teamAId), teamBId: Number(teamBId), maxOvers: Number(maxOvers), source,
              venue: venue || null, startsAt: startsAt ? new Date(startsAt).toISOString() : null,
              tournamentId: tournamentId ? Number(tournamentId) : null,
            },
          })}>
          <TeamSelect name="teamAId" label="First team" teams={teams} />
          <TeamSelect name="teamBId" label="Second team" teams={teams} />
          <label>Overs a side<input name="maxOvers" type="number" min="1" max="50" defaultValue="20" required /></label>
          <label>Venue<input name="venue" maxLength={80} /></label>
          <label>Starts<input name="startsAt" type="datetime-local" /></label>
          <label>Tournament
            <select name="tournamentId">
              <option value="">None</option>
              {(tournamentList.data?.tournaments ?? []).filter((t) => !t.season).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <label>Scored by
            <select name="source">
              <option value="manual">A scorer, by hand</option>
              <option value="simulator">The simulator</option>
              <option value="provider">A data provider (stub)</option>
            </select>
          </label>
        </AdminForm>
        <AdminForm name="Add a player" action="Add player" done="Player added"
          send={({ teamId, name }) => api('/admin/players', { body: { teamId: Number(teamId), name } })}>
          <TeamSelect name="teamId" label="Team" teams={teams} />
          <label>Player name<input name="name" required maxLength={40} /></label>
        </AdminForm>
        <AdminForm name="Add a team" action="Add team" done="Team added" onDone={teamList.reload}
          send={(body) => api('/admin/teams', { body })}>
          <label>Team name<input name="name" required maxLength={40} /></label>
          <label>Short code<input name="code" required maxLength={4} /></label>
          <label>Colour<input name="color" type="color" defaultValue="#2b8fe8" /></label>
        </AdminForm>
        <AdminForm name="Add a tournament" action="Add tournament" done="Tournament added" onDone={tournamentList.reload}
          send={(body) => api('/admin/tournaments', { body })}>
          <label>Tournament name<input name="name" required maxLength={60} /></label>
        </AdminForm>
      </div>
      <Users />
    </>
  );
}

export function AdminPage() {
  const { session } = useApp();
  useEffect(() => { document.title = 'Admin · Krikbuzz Live'; }, []);
  return (
    <Frame subtitle="Admin" className="page">
      <header className="page-head"><h1 className="page-title">Admin</h1></header>
      {session?.user.role === 'admin'
        ? <Setup />
        : <Empty Icon={ShieldAlert} title="This page is for admins">Log in with an admin account to use it.</Empty>}
    </Frame>
  );
}
