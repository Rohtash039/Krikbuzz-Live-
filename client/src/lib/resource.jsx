// One thing fetched for a page, with its loading, missing and failed states.
import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, SearchX, WifiOff } from 'lucide-react';
import { api } from '../api.js';
import { Empty } from '../components/ui.jsx';
import { t } from '../i18n/index.js';

export function useResource(path) {
  const [result, setResult] = useState({ data: null, error: null });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let closed = false;
    api(path).then(
      (data) => !closed && setResult({ data, error: null }),
      (error) => !closed && setResult((r) => ({ ...r, error })));
    return () => { closed = true; };
  }, [path, attempt]);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...result, reload };
}

export function Loaded({ resource, missing, children }) {
  const { data, error, reload } = resource;
  if (error?.status === 404) return <Empty Icon={SearchX} title={missing} />;
  if (!data && error) {
    return (
      <Empty Icon={WifiOff} title={t('resource.failed')} action={(
        <button type="button" className="btn btn-primary" onClick={reload}><RefreshCw size={16} aria-hidden="true" /> {t('common.tryAgain')}</button>
      )}>{error.message}</Empty>
    );
  }
  if (!data) {
    return (
      <div className="skeleton" role="status" aria-label={t('common.loading')}>
        <div className="bone" /><div className="bone" /><div className="bone" />
      </div>
    );
  }
  return children(data);
}

export const Stats = ({ items }) => (
  <dl className="tiles">
    {items.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value ?? '—'}</dd></div>)}
  </dl>
);
