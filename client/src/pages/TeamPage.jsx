import { useEffect } from 'react';
import { Frame } from '../components/Frame.jsx';
import { Crest } from '../components/ui.jsx';
import { Link } from '../lib/router.jsx';
import { Loaded, Stats, useResource } from '../lib/resource.jsx';
import { MatchCard } from './MatchesPage.jsx';
import { t } from '../i18n/index.js';
import { pageTitle } from '../lib/title.js';

export function TeamPage({ id }) {
  const resource = useResource(`/teams/${id}`);
  const name = resource.data?.team.name;
  useEffect(() => { document.title = pageTitle(name ?? t('team.title')); }, [name]);

  return (
    <Frame subtitle={name && <span translate="no">{name}</span>} className="page">
      <Loaded resource={resource} missing={t('team.missing')}>
        {({ team, players, record, matches }) => (
          <>
            <header className="page-head">
              <h1 className="page-title" translate="no"><Crest name={team.name} size={44} /> {team.name}</h1>
            </header>
            <Stats items={[[t('team.played'), record.played], [t('team.won'), record.won], [t('team.lost'), record.lost], [t('team.tied'), record.tied]]} />
            <section className="page-section" aria-label={t('team.squad')}>
              <h2>{t('team.squad')}</h2>
              <ul className="rows card" translate="no">
                {players.map((p) => <li key={p.id}><Link to={`/players/${p.id}`}>{p.name}</Link></li>)}
              </ul>
            </section>
            <section className="page-section" aria-label={t('team.recent')}>
              <h2>{t('team.recent')}</h2>
              {matches.length
                ? <div className="cards">{matches.map((m) => <MatchCard key={m.id} match={m} />)}</div>
                : <p className="hint card">{t('team.none')}</p>}
            </section>
          </>
        )}
      </Loaded>
    </Frame>
  );
}
