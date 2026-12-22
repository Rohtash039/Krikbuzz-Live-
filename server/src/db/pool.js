import pg from 'pg';
import { config } from '../config.js';
import { databaseOptions } from './tls.js';

export const connectionOptions = databaseOptions(config.databaseUrl);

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
