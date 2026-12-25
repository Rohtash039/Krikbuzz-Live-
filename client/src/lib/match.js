// Which match the screen is about, for everything that talks to the server about it.
import { createContext, useCallback, useContext } from 'react';
import { api } from '../api.js';

export const MatchId = createContext('demo');

/** @param {string} [id] @returns {(path: string, options?: { body?: any, method?: string }) => Promise<any>} */
export function useMatchApi(id) {
  const current = useContext(MatchId);
  const match = id ?? current;
  return useCallback((path, options) => api(`/matches/${match}${path}`, options), [match]);
}
