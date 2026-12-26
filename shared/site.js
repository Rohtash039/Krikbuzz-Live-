// Addresses, shared by the browser (which page to draw) and the server (the canonical link).

/** What "/" shows: 'live' for the demo match, 'matches' for the list. Rebuild after changing. */
export const HOME_PAGE = 'live';

const ID = '([\\w-]{1,80})';
/** @type {[string, RegExp][]} */
const ROUTES = [
  ['matches', /^\/matches$/],
  ['match', new RegExp(`^/matches/${ID}$`)],
  ['player', new RegExp(`^/players/${ID}$`)],
  ['team', new RegExp(`^/teams/${ID}$`)],
  ['tournaments', /^\/tournaments$/],
  ['tournament', new RegExp(`^/tournaments/${ID}$`)],
  ['profile', /^\/profile$/],
  ['leagues', /^\/leagues$/],
  ['league', new RegExp(`^/leagues/${ID}$`)],
  ['moderate', /^\/moderate$/],
  ['login', /^\/login$/],
  ['privacy', /^\/privacy$/],
  ['terms', /^\/terms$/],
  ['admin', /^\/admin$/],
  ['score', new RegExp(`^/admin/score/${ID}$`)],
];

/**
 * @param {string} path
 * @param {string} [home]
 * @returns {{ page: string, id?: string }}
 */
export function routeFor(path, home = HOME_PAGE) {
  const clean = path.length > 1 ? path.replace(/\/$/, '') : path;
  if (clean === '/') return home === 'matches' ? { page: 'matches' } : { page: 'match', id: 'demo' };
  for (const [page, pattern] of ROUTES) {
    const found = pattern.exec(clean);
    if (found) return found[1] ? { page, id: found[1] } : { page };
  }
  return { page: 'missing' };
}

/** The one address a page is known by, or null if there is no page. */
/**
 * @param {string} path
 * @param {string} [home]
 */
export function canonicalPath(path, home = HOME_PAGE) {
  const route = routeFor(path, home);
  if (route.page === 'missing') return null;
  if (path === '/') return home === 'matches' ? '/matches' : '/matches/demo';
  return path.replace(/\/$/, '');
}
