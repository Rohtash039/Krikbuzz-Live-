// Is this instance able to do its job? The database answers, and the demo is bowling.
// /api/health stays a plain "the process is up", which the hosting service restarts on.
import { query } from './db/pool.js';
import { getMatch } from './core/store.js';
import { shared } from './core/cache.js';
import { config } from './config.js';

const recent = shared(1000); // a monitor polling hard costs one query a second

export const lastDemoBall = () => getMatch('demo')?.events.at(-1)?.ts ?? null;

async function databaseUp() {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, 2000, false); });
  const answered = query('SELECT 1').then(() => true, () => false);
  try {
    return await Promise.race([answered, late]);
  } finally {
    clearTimeout(timer);
  }
}

export const readiness = () => recent('ready', async () => {
  const database = await databaseUp();
  const last = lastDemoBall();
  const age = last === null ? null : Math.round((Date.now() - last) / 1000);
  // With the simulator switched off nobody expects balls.
  const bowling = !config.simEnabled || (age !== null && age <= config.alertAfterMs / 1000);
  const ready = database && bowling;
  return {
    ready,
    body: { status: ready ? 'ready' : 'not ready', database: database ? 'ok' : 'down', lastBallSeconds: age },
  };
});
