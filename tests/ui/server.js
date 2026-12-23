// Builds the client into its own folder and serves it from a fresh test database.
// The simulator is off, so tests decide exactly which balls are bowled.
import { execSync } from 'node:child_process';
import { freshDb } from '../helpers/db.js';
import { ADMIN } from '../helpers/server.js';

Object.assign(process.env, {
  CLIENT_DIST: 'client/dist-test',
  DATABASE_URL: await freshDb('ui'),
  PORT: '3210',
  JWT_SECRET: 'test-secret-only',
  ADMIN_EMAIL: ADMIN.email,
  ADMIN_PASSWORD: ADMIN.password,
  SIM_ENABLED: 'false',
  LIMIT_LOGIN_PER_USER: '200', // every spec signs the same admin in, within a minute or two
  COMMENTARY_WARMUP: 'false',
});
execSync('npx vite build --config client/vite.config.js', { stdio: 'inherit' });
await import('../../server/src/index.js');
