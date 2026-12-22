// Exactly one instance runs the simulator: whoever holds a Postgres advisory lock on a
// dedicated connection. Followers keep retrying and take over if the leader goes away.
import pg from 'pg';
import { connectionOptions } from '../db/pool.js';
import { config } from '../config.js';
import { listMatches, refresh } from '../core/store.js';
import { bowl, StaleStateError } from './writer.js';

const LOCK_ID = 727002;
let client = null;
let leading = false;
let stopped = false;
let timer = null;
let poller = null;

export const isLeader = () => leading;

async function campaign() {
  if (stopped || leading) return;
  try {
    if (!client) {
      const fresh = new pg.Client({ ...connectionOptions, keepAlive: true });
      fresh.on('error', () => demote(fresh));
      fresh.on('end', () => demote(fresh));
      await fresh.connect();
      client = fresh;
    }
    const { rows } = await client.query('SELECT pg_try_advisory_lock($1) AS locked', [LOCK_ID]);
    if (rows[0].locked) {
      leading = true;
      console.log('simulator: this instance is the leader');
      for (const match of listMatches()) await refresh(match.id);
      tick(Date.now());
    }
  } catch (err) {
    console.error('simulator election:', err.message);
    demote(client);
  }
}

function demote(source) {
  if (source !== client) return;
  leading = false;
  clearTimeout(timer);
  client?.end().catch(() => {});
  client = null;
}

/** Schedules against target times, so a slow database write does not stretch the interval. */
function tick(due) {
  timer = setTimeout(async () => {
    for (const match of listMatches()) {
      try {
        await bowl(match.id);
      } catch (err) {
        if (err instanceof StaleStateError) await refresh(match.id);
        else console.error('simulator:', err.message);
      }
    }
    if (leading && !stopped) tick(Math.max(due + config.tickMs, Date.now()));
  }, Math.max(due - Date.now(), 0));
}

export function startSimulator() {
  // Followers without Redis learn of new balls by polling; with Redis the bus delivers them
  // and this only covers missed pub/sub messages.
  poller = setInterval(() => {
    if (config.simEnabled) campaign();
    if (!leading) for (const match of listMatches()) refresh(match.id);
  }, 1000);
  if (config.simEnabled) campaign();
}

export async function stopSimulator() {
  stopped = true;
  clearTimeout(timer);
  clearInterval(poller);
  leading = false;
  await client?.end().catch(() => {});
}
