import { codeFor } from '../../shared/errors.js';
import { log, safeError, frames } from './log.js';
import { track } from './tracking.js';

// For messages without a code of their own. The underscore keeps them apart from the
// translation keys, so none of them can replace a specific message on screen.
const BY_STATUS = {
  400: 'bad_request', 401: 'unauthorized', 403: 'access_denied', 404: 'not_found', 409: 'conflict',
  413: 'too_large', 422: 'refused', 429: 'rate_limited', 503: 'unavailable',
};
const PARSING = { 'entity.parse.failed': 'Request body is not valid JSON', 'entity.too.large': 'Request is too large' };

/** The last handler: every error leaves as { error, code }. */
export function errors(err, req, res, _next) {
  const status = err.status ?? 500;
  if (status >= 500) {
    // One of our own (busy, email off) is expected; anything else is a fault worth a report.
    const ours = err instanceof HttpError;
    log[ours ? 'warn' : 'error']('request failed', { requestId: req.requestId, status, ...safeError(err), ...(!ours && { at: frames(err) }) });
    if (!ours) track(err, { requestId: req.requestId });
  }
  if (err.headers) res.set(err.headers);
  // Only our own messages go out; anything unexpected stays in the log.
  const message = PARSING[err.type]
    ?? (status >= 500 && !(err instanceof HttpError) ? 'Something went wrong' : err.message);
  res.status(status).json({ error: message, ...(codeFor(message) ?? { code: BY_STATUS[status] ?? 'server_error' }) });
}

export class HttpError extends Error {
  constructor(status, message, headers) {
    super(message);
    this.status = status;
    this.headers = headers;
  }
}
