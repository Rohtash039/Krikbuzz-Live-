// Versioned migrations: each .sql file runs once, in name order, and is recorded.
// Only ever add files; never edit one that has shipped.
import fs from 'node:fs/promises';
import { transaction, unlimited } from './pool.js';

const DIR = new URL('./migrations/', import.meta.url);

export async function migrate() {
  const files = (await fs.readdir(DIR)).filter((f) => f.endsWith('.sql')).sort();
  // One transaction under an advisory lock: instances booting together take turns, and a
  // failed migration leaves nothing half-applied.
  await transaction(async (client) => {
    await unlimited(client); // waiting for another instance's migrations counts too
    await client.query('SELECT pg_advisory_xact_lock(727001)');
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    const { rows } = await client.query('SELECT name FROM schema_migrations');
    const done = new Set(rows.map((r) => r.name));
    for (const file of files.filter((f) => !done.has(f))) {
      await client.query(await fs.readFile(new URL(file, DIR), 'utf8'));
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
    }
  });
}
