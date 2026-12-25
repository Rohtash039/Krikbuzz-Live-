// Sliding window. Uses Redis when present so the limit holds across instances.
import crypto from 'node:crypto';
import { redis } from '../realtime/bus.js';
import { log, safeError } from '../log.js';

export function memoryLimiter(max, windowMs) {
  const hits = new Map();
  setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [key, times] of hits) if (times.at(-1) < cutoff) hits.delete(key);
  }, 60_000).unref();
  /** Returns 0 if allowed, otherwise the milliseconds until the next slot. */
  return (key, now = Date.now()) => {
    const times = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    hits.set(key, times);
    if (times.length >= max) return windowMs - (now - times[0]);
    times.push(now);
    return 0;
  };
}

const SCRIPT = `
redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, ARGV[1] - ARGV[2])
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[3]) then
  return ARGV[2] - (ARGV[1] - redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')[2])
end
redis.call('ZADD', KEYS[1], ARGV[1], ARGV[4])
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return 0`;

/** @returns {(key: string) => Promise<number>} */
export function limiter(name, max, windowMs) {
  const local = memoryLimiter(max, windowMs);
  return async (key) => {
    if (redis) {
      try {
        return Number(await redis.eval(SCRIPT, 1, `rl:${name}:${key}`, Date.now(), windowMs, max, crypto.randomUUID()));
      } catch (err) {
        log.error('redis rate limit failed', safeError(err));
      }
    }
    return local(key);
  };
}
