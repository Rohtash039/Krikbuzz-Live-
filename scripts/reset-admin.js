// Sets the admin's password and role from ADMIN_EMAIL and ADMIN_PASSWORD. The password is
// read from the environment, never from arguments, so it stays out of shell history.
//   PowerShell: $env:DATABASE_URL='...'; $env:ADMIN_PASSWORD='...'; npm run admin:reset
import { config } from '../server/src/config.js';
import { closePools } from '../server/src/db/pool.js';
import { resetAdmin } from '../server/src/auth.js';

const { adminEmail, adminPassword, databaseUrl } = config;
if (!adminEmail || !adminPassword || adminPassword.length < 8) {
  console.error('Set ADMIN_EMAIL and an ADMIN_PASSWORD of at least 8 characters.');
  process.exit(1);
}

const target = new URL(databaseUrl);
console.log(`Resetting admin ${adminEmail} on ${target.host}${target.pathname}`);
await resetAdmin(adminEmail, adminPassword);
await closePools();
console.log('Done.');
