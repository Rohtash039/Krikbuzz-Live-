// Throwaway databases for tests. Every name must end in _test, so a typo can never reach
// a real database.
import pg from 'pg';

const SERVER = process.env.TEST_DATABASE_SERVER || 'postgres://krik:krik@localhost:5433';

export const urlFor = (name) => `${SERVER}/${name}`;

async function admin(sql) {
  const client = new pg.Client({ connectionString: urlFor('postgres') });
  await client.connect();
  try {
    return await client.query(sql);
  } finally {
    await client.end();
  }
}

function checkName(name) {
  if (!/^[a-z0-9_]+_test$/.test(name)) throw new Error(`refusing to touch database "${name}"`);
}

/** Drops and recreates a database, returning its connection string. */
export async function freshDb(label) {
  const name = `it_${label}_test`;
  checkName(name);
  await admin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await admin(`CREATE DATABASE ${name}`);
  return urlFor(name);
}

export async function dropDb(label) {
  const name = `it_${label}_test`;
  checkName(name);
  await admin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
}

/** Runs one statement against a test database. */
export async function sql(url, text, params) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query(text, params)).rows;
  } finally {
    await client.end();
  }
}
