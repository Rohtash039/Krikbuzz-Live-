import fs from 'node:fs/promises';
import pg from 'pg';
import { config } from '../config.js';

const local = /@(localhost|127\.0\.0\.1|postgres)[:/]/.test(config.databaseUrl);

// Hosted Postgres (Supabase, Neon) requires TLS. Set DATABASE_CA to also verify the certificate.
export const connectionOptions = {
  connectionString: config.databaseUrl,
  ssl: local ? false : process.env.DATABASE_CA
    ? { ca: process.env.DATABASE_CA }
    : { rejectUnauthorized: false },
};

export const pool = new pg.Pool({ ...connectionOptions, max: 10 });
pool.on('error', (err) => console.error('postgres pool error:', err.message));

export const query = (text, params) => pool.query(text, params);

export async function transaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function migrate() {
  const sql = await fs.readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  // Two instances may boot together; CREATE TABLE IF NOT EXISTS is not race-safe on its own.
  await transaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(727001)');
    await client.query(sql);
  });
}
