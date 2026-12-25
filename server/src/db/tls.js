// How to connect to Postgres. Anything that is not this machine must present a certificate we
// can verify: encryption without that check still lets someone in the middle read everything.
import fs from 'node:fs';
import { log } from '../log.js';

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]', 'postgres']); // "postgres": the compose service

/** DATABASE_CA holds a PEM (newlines may be written as \n) or the path of a .crt file. */
function authority(value) {
  if (!value) return undefined;
  return value.includes('-----BEGIN') ? value.replace(/\\n/g, '\n') : fs.readFileSync(value, 'utf8');
}

export function databaseOptions(databaseUrl, env = process.env) {
  const url = new URL(databaseUrl);
  // pg lets ssl* settings in the URL override the ones below, so none are passed on.
  for (const key of [...url.searchParams.keys()]) {
    if (key.startsWith('ssl')) url.searchParams.delete(key);
  }
  const connectionString = url.toString();
  if (LOCAL.has(url.hostname)) return { connectionString, ssl: false };
  if (env.DATABASE_TLS_INSECURE === 'true') {
    log.warn('DATABASE_TLS_INSECURE: the database certificate is NOT being verified.');
    return { connectionString, ssl: { rejectUnauthorized: false } };
  }
  const ca = authority(env.DATABASE_CA);
  return { connectionString, ssl: { rejectUnauthorized: true, ...(ca && { ca }) } };
}
