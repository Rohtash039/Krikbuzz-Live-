import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { renew, session } from '../api.js';
import { useMatchApi } from './match.js';

export function useMedia(query) {
  const [matches, setMatches] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const list = matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener('change', update);
    return () => list.removeEventListener('change', update);
  }, [query]);
  return matches;
}

export function useSession() {
  const current = useSyncExternalStore(session.subscribe, session.get);
  useEffect(() => {
    localStorage.removeItem('session'); // tokens used to be kept here
    renew();
    addEventListener('online', renew);
    return () => removeEventListener('online', renew);
  }, []);
  return current;
}

export function useToasts() {
  const [toasts, setToasts] = useState([]);
  const notify = useCallback((message, tone = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, message, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);
  return [toasts, notify];
}

/** The fan's own predictions. Lives above the tabs so results are announced from anywhere. */
export function usePredictions(signedIn, refreshKey, notify) {
  const matchApi = useMatchApi();
  const [mine, setMine] = useState([]);
  const [error, setError] = useState('');
  const seen = useRef(null);
  const userId = signedIn?.user.id;

  const reload = useCallback(async () => {
    if (!userId) return;
    try {
      const { predictions } = await matchApi('/predictions');
      for (const p of predictions) {
        const key = `${p.run}-${p.innings}-${p.over}`;
        if (p.status === 'scored' && seen.current?.get(key) === 'pending') {
          notify(p.points
            ? `+${p.points} points! Over ${p.over} went for ${p.actual}.`
            : `Over ${p.over} went for ${p.actual}. No points this time.`, p.points ? 'good' : 'info');
        }
      }
      seen.current = new Map(predictions.map((p) => [`${p.run}-${p.innings}-${p.over}`, p.status]));
      setMine(predictions);
    } catch (e) {
      setError(e.message);
    }
  }, [userId, notify, matchApi]);

  useEffect(() => {
    if (!userId) {
      seen.current = null;
      setMine([]);
    } else reload();
  }, [userId, reload, refreshKey]);

  const predict = useCallback(async (target, bucket) => {
    setError('');
    try {
      await matchApi('/predictions', { body: { ...target, bucket } });
    } catch (e) {
      setError(e.message);
    }
    await reload();
  }, [reload, matchApi]);

  return { mine, error, predict };
}
