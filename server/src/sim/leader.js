// Exactly one instance runs the simulator: whoever holds a Postgres advisory lock on a
// dedicated connection. Followers keep retrying and take over if the leader goes away.
// Every simulated match has its own timer, so none can hold up another.
import pg from 'pg';
import { connectionOptions } from '../db/pool.js';
import { config } from '../config.js';
import { listMatches, getMatch, refresh, sync } from '../core/store.js';
import { bowl, StaleStateError } from './writer.js';
import { log, report, safeError } from '../log.js';

const LOCK_ID = 727002;
const timers = new Map(); // matchId -> timeout
let term = 0; // bumped on losing the lock, so a ball in flight cannot restart an old timer
/** @type {pg.Client | null} */
let client = null;
let leading = false;
let stopped = false;
/** @type {NodeJS.Timeout | undefined} */
let election;
let campaigning = false;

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
      else log.error('simulator failed', { match: id, ...safeError(err) });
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
  if (stopped || leading || campaigning) return;
  campaigning = true;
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
      log.info('simulator: this instance is the leader');
      for (const match of listMatches()) await refresh(match.id);
      arrange();
    }
  } catch (err) {
    log.error('simulator election failed', safeError(err));
    demote(client);
  } finally {
    campaigning = false;
  }
}

function demote(source) {
  if (source !== client) return;
  halt();
  client?.end().catch(() => {});
  client = null;
}

/**
 * Picks up what other instances wrote, once a second, whether or not this one simulates.
 * Returns stop().
 */
export function startSync() {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    await sync().catch(report('sync'));
    busy = false;
    arrange();
  }, 1000);
  return () => clearInterval(timer);
}

/** Stands for leader, and keeps standing in case the leader goes away. */
export function startSimulator() {
  if (!config.simEnabled) return;
  election = setInterval(campaign, 1000);
  campaign();
}

export async function stopSimulator() {
  stopped = true;
  halt();
  clearInterval(election);
  await client?.end().catch(() => {});
}
