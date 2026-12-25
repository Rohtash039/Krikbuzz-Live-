// Error tracking, only when SENTRY_DSN is set: the library is not even loaded otherwise. Sentry
// is given the same scrubbed description that goes to the log, never the error object itself.
import { safeError, log } from './log.js';
import { SLUG } from '../../shared/brand.js';

/** @type {any} */
let sentry = null;

export async function initTracking(dsn) {
  if (!dsn) return;
  const Sentry = await import('@sentry/node');
  Sentry.init({
    dsn,
    defaultIntegrations: false, // nothing is gathered by itself: no requests, console or breadcrumbs
    // All of this is collected unless refused.
    dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false },
    serverName: SLUG,
    beforeSend(event) {
      delete event.request;
      delete event.user;
      delete event.breadcrumbs;
      return event;
    },
  });
  sentry = Sentry;
  log.info('error tracking is on');
}

export function track(err, tags = {}) {
  if (!sentry) return;
  const safe = new Error(safeError(err).error);
  safe.name = err?.name ?? 'Error';
  safe.stack = [safe.message, ...String(err?.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line))].join('\n');
  sentry.captureException(safe, { tags });
}

export const flushTracking = async () => { await sentry?.flush(2000); };
