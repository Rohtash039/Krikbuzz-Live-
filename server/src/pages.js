// The page itself, for any address the app draws: with its canonical address written in, and a
// real 404 where there is nothing.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { canonicalPath, routeFor } from '../../shared/site.js';
import { ensureMatch } from './core/store.js';
import { findRecord } from './core/records.js';
import { query } from './db/pool.js';
import { config } from './config.js';

const TABLES = { team: 'teams', player: 'players', tournament: 'tournaments' };

/** Whether the thing a page is about is there. */
/** @param {{ page: string, id?: any }} route */
async function exists({ page, id }) {
  if (page === 'missing') return false;
  if (page === 'match') return Boolean(await ensureMatch(id) ?? await findRecord(id));
  if (!TABLES[page]) return true; // leagues are private: their page does not say
  const number = /^\d{1,9}$/.test(id);
  return number && (await query(`SELECT 1 FROM ${TABLES[page]} WHERE id = $1`, [id])).rows.length > 0;
}

export function pages(dist) {
  const site = (config.appUrl ?? '').replace(/\/$/, ''); // never taken from the Host header
  return async (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const html = await readFile(join(dist, 'index.html'), 'utf8');
    const path = canonicalPath(req.path); // only known routes, so nothing to escape
    // If the database cannot say, the page is served as usual: an outage is not a 404.
    const found = await exists(routeFor(req.path)).catch(() => true);
    res.status(found ? 200 : 404).set('Cache-Control', 'no-cache').type('html')
      .send(path && found ? html.replace('</head>', `<link rel="canonical" href="${site}${path}">\n</head>`) : html);
  };
}
