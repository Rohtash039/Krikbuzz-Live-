// The page itself, for any address the app draws: with a title and link preview for what it is
// about, its canonical address, and a real 404 where there is nothing.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { canonicalPath, routeFor } from '../../shared/site.js';
import { BRAND, SITE_NAME } from '../../shared/brand.js';
import { ensureMatch } from './core/store.js';
import { describe } from './core/views.js';
import { findRecord, summaryOf } from './core/records.js';
import { query } from './db/pool.js';
import { config } from './config.js';

const one = async (sql, id) => (/^\d{1,9}$/.test(id) ? (await query(sql, [id])).rows[0] : undefined);

/** A match's line for a preview: the score while it is played, the result after. */
function matchPreview(match) {
  const title = match.teams.length === 2 ? `${match.teams[0]} vs ${match.teams[1]}` : match.name;
  const score = match.score.map((s) => `${s.team} ${s.runs}/${s.wickets} (${s.overs})`).join(', ');
  const description = match.result ?? (score || `${match.name}: ball by ball on ${SITE_NAME}`);
  return { title, description };
}

/**
 * What a page is about: null if there is nothing there, {} for a page with no subject of its own.
 * @param {{ page: string, id?: any }} route
 * @returns {Promise<{ title?: string, description?: string } | null>}
 */
async function subjectOf({ page, id }) {
  if (page === 'missing') return null;
  if (page === 'match') {
    const live = await ensureMatch(id);
    const record = live ? null : await findRecord(id);
    if (!live && !record) return null;
    return matchPreview(live ? describe(live) : summaryOf(record));
  }
  if (page === 'team') {
    const team = await one('SELECT name FROM teams WHERE id = $1', id);
    return team ? { title: team.name, description: `Squad, record and recent matches of ${team.name}` } : null;
  }
  if (page === 'player') {
    const player = await one('SELECT p.name, t.name AS team FROM players p JOIN teams t ON t.id = p.team_id WHERE p.id = $1', id);
    return player ? { title: player.name, description: `${player.name} of ${player.team}: batting and bowling figures` } : null;
  }
  if (page === 'tournament') {
    const found = await one('SELECT name, season FROM tournaments WHERE id = $1', id);
    if (!found) return null;
    const title = found.season ? `${found.name}, season ${found.season}` : found.name;
    return { title, description: `Points table and results: ${title}` };
  }
  return {}; // leagues are private, so their pages say nothing about them
}

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = (text) => String(text).replace(/[&<>"']/g, (c) => ENTITIES[/** @type {keyof typeof ENTITIES} */ (c)]);

/**
 * @param {string} html the built page
 * @param {{ title?: string, description?: string }} subject
 * @param {string} site the public address, or '' if not known
 * @param {string} path the canonical path
 */
function dressed(html, subject, site, path) {
  const title = subject.title ? `${subject.title} · ${SITE_NAME}` : SITE_NAME;
  const description = subject.description ?? BRAND.description;
  const tags = [
    ['og:type', 'website'], ['og:site_name', SITE_NAME], ['og:title', title], ['og:description', description],
    // Previews need full addresses, which are only known if the server was told its own.
    ...(site ? [['og:url', `${site}${path}`], ['og:image', `${site}/social.png`], ['og:image:width', '1200'], ['og:image:height', '630']] : []),
  ].map(([property, content]) => `<meta property="${property}" content="${escape(content)}">`);
  tags.push(`<meta name="twitter:card" content="${site ? 'summary_large_image' : 'summary'}">`,
    `<link rel="canonical" href="${escape(`${site}${path}`)}">`);
  // Replacements are functions, so a "$" in a name is just a "$".
  return html
    .replace(/<title>[^<]*<\/title>/, () => `<title>${escape(title)}</title>`)
    .replace(/(<meta name="description" content=")[^"]*(">)/, (_, open, close) => `${open}${escape(description)}${close}`)
    .replace('</head>', () => `${tags.join('\n')}\n</head>`);
}

export function pages(dist) {
  const site = (config.appUrl ?? '').replace(/\/$/, ''); // never taken from the Host header
  return async (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const html = await readFile(join(dist, 'index.html'), 'utf8');
    const path = canonicalPath(req.path);
    // If the database cannot say, the page is served as usual: an outage is not a 404.
    const subject = await subjectOf(routeFor(req.path)).catch(() => ({}));
    res.status(subject ? 200 : 404).set('Cache-Control', 'no-cache').type('html')
      .send(path && subject ? dressed(html, subject, site, path) : html);
  };
}
