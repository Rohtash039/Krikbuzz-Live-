import { useEffect, useState } from 'react';
import { Copy, Users } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../lib/app.js';
import { Frame } from '../components/Frame.jsx';
import { Empty } from '../components/ui.jsx';
import { Link, navigate } from '../lib/router.jsx';
import { Loaded, useResource } from '../lib/resource.jsx';
import { t } from '../i18n/index.js';
import { pageTitle } from '../lib/title.js';

/** An invite link carries its code after "#", so it is never sent to the server in an address. */
function useInviteCode() {
  const [code, setCode] = useState('');
  useEffect(() => {
    const read = () => {
      const found = /^#join=([A-Za-z0-9]{8})$/.exec(location.hash);
      if (!found) return;
      history.replaceState(null, '', location.pathname);
      setCode(found[1]);
    };
    read();
    addEventListener('hashchange', read);
    return () => removeEventListener('hashchange', read);
  }, []);
  return [code, setCode];
}

function NeedsLogin() {
  const { login } = useApp();
  return (
    <Empty Icon={Users} title={t('league.logIn')} action={(
      <button type="button" className="btn btn-primary" onClick={login}>{t('nav.logIn')}</button>
    )}>{t('league.intro')}</Empty>
  );
}

function MyLeagues({ code, setCode }) {
  const resource = useResource('/leagues');
  const [name, setName] = useState('');
  const [error, setError] = useState(/** @type {Record<string, string>} */ ({}));

  const enter = (where, path, body) => async (event) => {
    event.preventDefault();
    setError({});
    try {
      const { league } = await api(path, { body });
      navigate(`/leagues/${league.id}`);
    } catch (e) {
      setError({ [where]: e.message });
    }
  };

  return (
    <>
      <Loaded resource={resource} missing={t('league.missing')}>
        {({ leagues }) => (leagues.length ? (
          <ul className="rows card">
            {leagues.map((l) => (
              <li key={l.id}>
                <Link to={`/leagues/${l.id}`} translate="no">{l.name}</Link>
                <span className="hint">{t('league.members', { count: l.members })}{l.owner ? ` · ${t('league.yours')}` : ''}</span>
              </li>
            ))}
          </ul>
        ) : <p className="hint card">{t('league.none')}</p>)}
      </Loaded>
      <div className="cards">
        <form className="card admin-form" aria-label={t('league.join')} onSubmit={enter('join', '/leagues/join', { code })}>
          <h3>{t('league.join')}</h3>
          <label>{t('league.code')}
            <input value={code} onChange={(e) => setCode(e.target.value)} required maxLength={8} autoCapitalize="characters" autoComplete="off" />
          </label>
          {error.join && <p className="error" role="alert">{error.join}</p>}
          <button type="submit" className="btn btn-primary">{t('league.joinButton')}</button>
        </form>
        <form className="card admin-form" aria-label={t('league.create')} onSubmit={enter('create', '/leagues', { name })}>
          <h3>{t('league.create')}</h3>
          <label>{t('league.name')}<input value={name} onChange={(e) => setName(e.target.value)} required minLength={3} maxLength={40} /></label>
          {error.create && <p className="error" role="alert">{error.create}</p>}
          <button type="submit" className="btn">{t('league.createButton')}</button>
        </form>
      </div>
    </>
  );
}

export function LeaguesPage() {
  const { session } = useApp();
  const [code, setCode] = useInviteCode(); // kept while the visitor logs in
  useEffect(() => { document.title = pageTitle(t('league.title')); });

  return (
    <Frame subtitle={t('league.title')} className="page">
      <header className="page-head"><h1 className="page-title">{t('league.title')}</h1></header>
      <p className="hint">{t('league.intro')}</p>
      {session ? <MyLeagues code={code} setCode={setCode} /> : <NeedsLogin />}
    </Frame>
  );
}

function League({ id }) {
  const { notify, session } = useApp();
  const [period, setPeriod] = useState('week');
  const resource = useResource(`/leagues/${id}?period=${period}`);
  const [error, setError] = useState('');

  const act = async (ask, path, after) => {
    if (ask && !window.confirm(ask)) return;
    setError('');
    try {
      await api(path, { method: 'DELETE' });
      after();
    } catch (e) {
      setError(e.message);
    }
  };

  async function copy(code) {
    const link = `${location.origin}/leagues#join=${code}`;
    try {
      await navigator.clipboard.writeText(link);
      notify(t('league.copied'), 'good');
    } catch {
      notify(link);
    }
  }

  return (
    <Loaded resource={resource} missing={t('league.missing')}>
      {({ league, table }) => (
        <>
          <header className="page-head">
            <h1 className="page-title" translate="no">{league.name}</h1>
            <button type="button" className="btn btn-sm" onClick={() => copy(league.code)}><Copy size={16} aria-hidden="true" /> {t('league.copy')}</button>
          </header>
          <p className="hint">{t('league.codeIs', { code: league.code })} · {t('league.members', { count: league.members })}</p>
          <div className="segmented full boards" role="group" aria-label={t('board.period')}>
            {['week', 'all'].map((choice) => (
              <button key={choice} type="button" aria-pressed={period === choice} onClick={() => setPeriod(choice)}>{t(`board.${choice}`)}</button>
            ))}
          </div>
          <p className="hint">{t('board.capNote')}</p>
          <div className="tablewrap card">
            <table>
              <thead>
                <tr>
                  <th scope="col">{t('predict.rank')}</th><th scope="col">{t('league.player')}</th>
                  <th scope="col">{t('predict.points')}</th><th scope="col">{t('predict.exact')}</th>
                  {league.owner && <th scope="col"><span className="sr-only">{t('admin.access')}</span></th>}
                </tr>
              </thead>
              <tbody>
                {table.map((row) => (
                  <tr key={row.userId} className={row.userId === session.user.id ? 'me' : undefined}>
                    <td>{row.rank}</td><th scope="row" translate="no">{row.name}</th><td className="strong">{row.points}</td><td>{row.exact}</td>
                    {league.owner && (
                      <td>
                        {row.userId !== session.user.id && (
                          <button type="button" className="btn btn-sm" aria-label={t('league.remove', { name: row.name })}
                            onClick={() => act(null, `/leagues/${id}/members/${row.userId}`, resource.reload)}>✕</button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          <button type="button" className="btn" onClick={() => act(t('league.leaveAsk'), `/leagues/${id}/members/me`, () => navigate('/leagues'))}>
            {t('league.leave')}
          </button>
          {league.owner && (
            <button type="button" className="btn btn-danger" onClick={() => act(t('league.deleteAsk'), `/leagues/${id}`, () => navigate('/leagues'))}>
              {t('league.delete')}
            </button>
          )}
        </>
      )}
    </Loaded>
  );
}

export function LeaguePage({ id }) {
  const { session } = useApp();
  useEffect(() => { document.title = pageTitle(t('league.one')); });
  return (
    <Frame subtitle={t('league.title')} className="page">
      {session ? <League id={id} /> : <NeedsLogin />}
    </Frame>
  );
}
