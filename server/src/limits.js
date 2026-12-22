// Per-address and per-account limits. Generous per address, because many real fans share one
// (a stadium, an office, a mobile carrier); tight where guessing matters.
import { config } from './config.js';
import { clientIp } from './client-ip.js';
import { limiter } from './core/ratelimit.js';
import { HttpError } from './http.js';

const MINUTE = 60_000;

/** A check for one limit: throws 429 with Retry-After once `max` per minute is passed. */
export function limit(name, max, message = 'Too many requests, try again shortly') {
  const take = limiter(name, max, MINUTE);
  return async (key) => {
    const wait = await take(key);
    if (wait) throw new HttpError(429, message, { 'Retry-After': String(Math.ceil(wait / 1000)) });
  };
}

/** The same as route middleware, counted per caller address. */
export function perAddress(name, max, message) {
  const check = limit(name, max, message);
  return (req, _res, next) => check(clientIp(req)).then(() => next(), next);
}

export const limits = config.limits;
