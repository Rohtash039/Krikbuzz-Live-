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

export const pool = new pg.Pool({ ...connectionOptions, max: 5 });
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
