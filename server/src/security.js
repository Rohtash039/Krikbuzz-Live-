// Response headers. The content policy allows only this app's own files: no inline script or
// style, no other origins. React sets styles through the DOM, which the policy permits.
import { config } from './config.js';

const HOST = /^([a-z0-9.-]+|\[[0-9a-f:]+\])(:\d{1,5})?$/i;

export function securityHeaders(req, res, next) {
  // 'self' covers WebSockets in current browsers; naming the host too covers older Safari.
  const host = HOST.test(req.headers.host ?? '') ? req.headers.host : null;
  res.set({
    'Content-Security-Policy': [
      "default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:", "font-src 'self'",
      `connect-src 'self'${host ? ` ws://${host} wss://${host}` : ''}`,
      "manifest-src 'self'", "worker-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'",
      "frame-ancestors 'none'",
      ...(config.production ? ['upgrade-insecure-requests'] : []),
    ].join('; '),
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), geolocation=(), microphone=(self)',
    ...(config.production && { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' }),
  });
  next();
}

export function noStore(_req, res, next) {
  res.set('Cache-Control', 'no-store');
  next();
}
