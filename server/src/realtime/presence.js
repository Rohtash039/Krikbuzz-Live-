// Is anyone watching? AI text is only written for an audience. Each instance counts its own
// sockets and, with Redis, tells the others.
import crypto from 'node:crypto';
import { redis, publish } from './bus.js';
import { viewers } from './hub.js';

const INSTANCE = crypto.randomUUID();
const others = new Map(); // instance -> { viewers, at }

export function startPresence() {
  if (!redis) return;
  setInterval(() => publish({ type: 'presence', instance: INSTANCE, viewers: viewers() }), 5000).unref();
}

export function notePresence({ instance, viewers: count }) {
  if (instance !== INSTANCE) others.set(instance, { viewers: count, at: Date.now() });
}

export const watched = () => viewers() > 0 ||
  [...others.values()].some((o) => o.viewers > 0 && Date.now() - o.at < 15_000);
