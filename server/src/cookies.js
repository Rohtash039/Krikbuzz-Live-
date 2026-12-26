// The refresh cookie: unreadable by scripts, never sent from other sites, and only to the
// account routes. The Origin check is a second lock for the same door. It has no expiry of its
// own, so the browser drops it on closing; the session on the server still has one.
import { config } from './config.js';

const NAME = 'krik_rt';
const attributes = () =>
  ['Path=/api/auth', 'HttpOnly', 'SameSite=Strict', config.production && 'Secure'].filter(Boolean).join('; ');

export function refreshCookie(req) {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [name, ...value] = part.trim().split('=');
    if (name === NAME) return value.join('=') || null;
  }
  return null;
}

export const setRefreshCookie = (res, token) =>
  res.append('Set-Cookie', `${NAME}=${token}; ${attributes()}`);

export const clearRefreshCookie = (res) => res.append('Set-Cookie', `${NAME}=; Max-Age=0; ${attributes()}`);

/** True when a browser says the request came from this site. */
export function sameOrigin(req) {
  try {
    return new URL(req.headers.origin).host === req.headers.host;
  } catch {
    return false;
  }
}
