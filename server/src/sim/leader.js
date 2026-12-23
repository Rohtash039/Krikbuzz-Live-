// Exactly one instance runs the simulator: whoever holds a Postgres advisory lock on a
// dedicated connection. Followers keep retrying and take over if the leader goes away.
// Every simulated match has its own timer, so none can hold up another.
import pg from 'pg';
import { connectionOptions } from '../db/pool.js';
import { config } from '../config.js';
import { listMatches, getMatch, refresh, sync } from '../core/store.js';
import { bowl, StaleStateError } from './writer.js';

const LOCK_ID = 727002;
const timers = new Map(); // matchId -> timeout
let term = 0; // bumped on losing the lock, so a ball in flight cannot restart an old timer
let client = null;
let leading = false;
let stopped = false;
let poller = null;

export const isLeader = () => leading;

const simulated = (match) => match.source === 'simulator' && ['live', 'innings_break'].includes(match.status);

/** Starts a timer for any simulated match that has none. */
function arrange() {
  if (!leading || stopped) return;
  for (const match of listMatches()) {
    if (simulated(match) && !timers.has(match.id)) tick(match.id, Date.now(), term);
  }
}

/** Schedules against target times, so a slow database write does not stretch the interval. */
function tick(id, due, mine) {
  timers.set(id, setTimeout(async () => {
    try {
      await bowl(id);
    } catch (err) {
      if (err instanceof StaleStateError) await refresh(id);
      else console.error(`simulator ${id}:`, err.message);
    }
    if (mine !== term) return;
    const match = getMatch(id);
    if (match && simulated(match)) tick(id, Math.max(due + config.tickMs, Date.now()), mine);
    else timers.delete(id);
  }, Math.max(due - Date.now(), 0)));
}

function halt() {
  term++;
  leading = false;
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
}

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
      arrange();
    }
  } catch (err) {
    console.error('simulator election:', err.message);
    demote(client);
  }
}

function demote(source) {
  if (source !== client) return;
  halt();
  client?.end().catch(() => {});
  client = null;
}

export function startSimulator() {
  let busy = false;
  poller = setInterval(async () => {
    if (config.simEnabled) campaign();
    if (busy) return;
    busy = true;
    await sync().catch((err) => console.error('sync:', err.message));
    busy = false;
    arrange();
  }, 1000);
  if (config.simEnabled) campaign();
}

export async function stopSimulator() {
  stopped = true;
  halt();
  clearInterval(poller);
  await client?.end().catch(() => {});
}
