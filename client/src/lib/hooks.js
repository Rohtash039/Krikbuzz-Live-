import { useCallback, useEffect, useRef, useState } from 'react';
import { api, matchApi } from '../api.js';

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
  const [session, setSession] = useState(() => {
    try { return JSON.parse(localStorage.getItem('session')); } catch { return null; }
  });
  useEffect(() => {
    if (session) localStorage.setItem('session', JSON.stringify(session));
    else localStorage.removeItem('session');
  }, [session]);
  // Drop a stored token that the server no longer accepts.
  useEffect(() => {
    if (session) api('/auth/me', { token: session.token }).catch((e) => e.status === 401 && setSession(null));
  }, []);
  return [session, setSession];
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
export function usePredictions(session, refreshKey, notify) {
  const [mine, setMine] = useState([]);
  const [error, setError] = useState('');
  const seen = useRef(null);
  const token = session?.token;

  const reload = useCallback(async () => {
    if (!token) return;
    try {
      const { predictions } = await matchApi('/predictions', { token });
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
  }, [token, notify]);

  useEffect(() => {
    if (!token) {
      seen.current = null;
      setMine([]);
    } else reload();
  }, [token, reload, refreshKey]);

  const predict = useCallback(async (target, bucket) => {
    setError('');
    try {
      await matchApi('/predictions', { token, body: { ...target, bucket } });
    } catch (e) {
      setError(e.message);
    }
    await reload();
  }, [token, reload]);

  return { mine, error, predict };
}
