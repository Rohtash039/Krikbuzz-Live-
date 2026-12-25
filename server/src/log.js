// Logs are one JSON object per line. Nothing personal goes into them: no emails, names,
// addresses, message text or query strings.
import { AsyncLocalStorage } from 'node:async_hooks';

/** What every line written while handling one request or job carries, e.g. its requestId. */
export const context = new AsyncLocalStorage();

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const threshold = LEVELS[/** @type {keyof typeof LEVELS} */ (process.env.LOG_LEVEL)] ?? LEVELS.info;

const EMAIL = /[^\s@"'<>]+@[^\s@"'<>]+\.[^\s@"'<>]+/g;
const ADDRESS = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
export const redact = (text) => String(text).replace(EMAIL, '[email]').replace(ADDRESS, '[address]').slice(0, 500);

/**
 * What of an error is safe to write down. A database error quotes row values (an email, a
 * message) in its text, so only its code and the names of what it hit are kept.
 */
export function safeError(err) {
  if (err?.severity && err?.code) {
    return { error: `database error ${err.code}`, table: err.table, constraint: err.constraint };
  }
  return { error: redact(err?.message ?? err) };
}

/** Where it happened: the stack without its first lines, which repeat the message. */
export const frames = (err) => String(err?.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line)).slice(0, 12)
  .map((line) => line.trim());

function write(level, msg, fields) {
  if (LEVELS[level] < threshold) return;
  const line = JSON.stringify({ time: new Date().toISOString(), level, msg, ...context.getStore(), ...fields });
  // Warnings and errors go to stderr, so that a script's own output stays clean.
  (LEVELS[level] >= LEVELS.warn ? process.stderr : process.stdout).write(`${line}\n`);
}

/** @typedef {(msg: string, fields?: Record<string, unknown>) => void} Write */
export const log = {
  /** @type {Write} */ debug: (msg, fields) => write('debug', msg, fields),
  /** @type {Write} */ info: (msg, fields) => write('info', msg, fields),
  /** @type {Write} */ warn: (msg, fields) => write('warn', msg, fields),
  /** @type {Write} */ error: (msg, fields) => write('error', msg, fields),
};

/** For `.catch()` on work nobody waits for. */
export const report = (label) => (err) => log.error(`${label} failed`, safeError(err));
