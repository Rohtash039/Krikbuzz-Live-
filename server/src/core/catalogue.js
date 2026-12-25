// Teams and their squads. The seeded six come from the simulator's line-ups.
import { TEAM_STYLES } from '../../../shared/teams.js';
import { query } from '../db/pool.js';
import { TEAMS } from '../sim/players.js';
import { COMPETITION } from '../../../shared/brand.js';

/** Adds anything missing; never changes what an admin has edited. */
export async function seedCatalogue() {
  for (const [name, squad] of Object.entries(TEAMS)) {
    const { code, color, deep } = TEAM_STYLES[name];
    await query('INSERT INTO teams (name, code, color, deep) VALUES ($1, $2, $3, $4) ON CONFLICT (name) DO NOTHING',
      [name, code, color, deep]);
    await query(
      `INSERT INTO players (team_id, name, position)
       SELECT t.id, p.name, p.position FROM teams t, unnest($2::text[]) WITH ORDINALITY AS p(name, position)
        WHERE t.name = $1
       ON CONFLICT (team_id, name) DO NOTHING`,
      [name, squad]);
  }
}

/** The demo's name and its league are stored; after a rename they are brought up to date. */
export async function applyBrand() {
  await query(`UPDATE matches SET name = $1 WHERE id = 'demo' AND name <> $1`, [COMPETITION]);
  // Only the demo's league has seasons.
  await query('UPDATE tournaments SET name = $1 WHERE season IS NOT NULL AND name <> $1', [COMPETITION]);
}
