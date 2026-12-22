// The caller's address, for rate limits. A header is believed only when we are told which one
// the proxy in front of us sets; otherwise anyone could write their own and dodge every limit.
import { config } from './config.js';

export function clientIp(req) {
  const named = config.clientIpHeader && req.headers[config.clientIpHeader];
  return (named && String(named).split(',')[0].trim()) || req.socket.remoteAddress || 'unknown';
}
