import pg from 'pg';
import { config } from '../config.js';
import { databaseOptions } from './tls.js';
import { report } from '../log.js';

export const connectionOptions = databaseOptions(config.databaseUrl);

/**
 * A pool whose statements cannot run for ever. The limits are set on each new connection rather
 * than sent as startup parameters, which some hosted poolers refuse.
 */
function open(max, statementMs) {
  const made = new pg.Pool({
    ...connectionOptions,
    max,
    connectionTimeoutMillis: 10_000,
    onConnect: (client) => client.query(
      `SET statement_timeout = ${statementMs}; SET idle_in_transaction_session_timeout = 30000`),
  });
  made.on('error', report('postgres pool'));
  return made;
}

export const pool = open(config.db.poolMax, config.db.statementTimeoutMs);
// Kept for the ball writer alone, so slow reads can never make a ball wait for a connection.
export const writePool = open(2, config.db.writeTimeoutMs);

/**
 * @param {string} text
 * @param {any[]} [params]
 */
export const query = (text, params) => pool.query(text, params);

/** For work that is allowed to take long, inside its transaction: migrations and rebuilds. */
export const unlimited = (client) => client.query('SET LOCAL statement_timeout = 0');

export async function transaction(fn, from = pool) {
  const client = await from.connect();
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

export const closePools = () => Promise.all([pool.end(), writePool.end()]);
