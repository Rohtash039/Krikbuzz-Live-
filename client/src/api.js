// HTTP and the session. The access token lives only in memory, out of reach of anything that
// reads storage; the HttpOnly cookie gets a new one after a reload or when it runs out.
// A sign-in lasts while the site is open: closing its last tab, or the browser, ends it.

import { has, t } from './i18n/index.js';

let token = null;
let current = null; // { user } while signed in
let renewal = null;
let timer = null;
let status = 'checking'; // then 'in', 'out', or 'offline' when the server cannot be asked
const listeners = new Set();
const announce = () => listeners.forEach((listener) => listener());

export const session = {
  get: () => current,
  status: () => status,
  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

// Remembers only that somebody signed in on this browser, so that they are shown the login page
// when the site is opened and that sign-in has ended. It is not a credential.
const RETURNING = 'krik-returning';
export function isReturning() {
  try { return Boolean(localStorage.getItem(RETURNING)); } catch { return false; }
}
export function forgetReturning() {
  try { localStorage.removeItem(RETURNING); } catch { /* storage blocked */ }
}

// The mark survives a reload of this tab, and records which history entry it was showing. The
// shared lock, held for as long as a signed-in tab lives, tells other tabs that the site is still
// open. Neither is secret.
const OPEN = 'krik-open';
let release = null;
const tabHistory = /** @type {any} */ (window).navigation; // the Navigation API, where there is one
const entry = () => tabHistory?.currentEntry?.key ?? '1';

function mark() {
  try { sessionStorage.setItem(OPEN, entry()); } catch { /* storage blocked: a reload will ask for the password again */ }
}
tabHistory?.addEventListener('currententrychange', () => { if (release) mark(); });

function holdOpen(signedIn) {
  if (signedIn) mark();
  else {
    try { sessionStorage.removeItem(OPEN); } catch { /* storage blocked */ }
  }
  if (signedIn === Boolean(release)) return;
  if (!signedIn) {
    release();
    release = null;
    return;
  }
  const closed = new Promise((resolve) => { release = resolve; });
  navigator.locks?.request(OPEN, { mode: 'shared' }, () => closed);
}

// A tab reopened after closing, or restored when the browser starts again, gets its storage and
// cookies back, and opens on the entry it was last showing. Its mark no longer counts then. Back
// also loads a page from history, but lands on a different entry from the one just left; a refresh
// is reported differently, and so is a tab the browser put to sleep to save memory. Without the
// Navigation API the two cannot be told apart, and both ask for the password.
let leftOn = null;
try { leftOn = sessionStorage.getItem(OPEN); } catch { /* storage blocked */ }
let broughtBack = performance.getEntriesByType('navigation')[0]?.['type'] === 'back_forward'
  && !(/** @type {any} */ (document).wasDiscarded) && leftOn === entry();
// Recorded at once, before anyone can press Back again.
if (leftOn !== null && !broughtBack) mark();

// Returning from Google sign-in: keep this tab marked open so renew() accepts the new cookie.
if (location.hash === '#google=ok') {
  history.replaceState(null, '', location.pathname + location.search);
  holdOpen(true);
}

async function stillOpen() {
  if (broughtBack) {
    broughtBack = false;
    holdOpen(false); // removed now, so that a refresh cannot bring it back either
  }
  try {
    if (sessionStorage.getItem(OPEN)) return true;
  } catch { /* storage blocked */ }
  const held = (await navigator.locks?.query())?.held ?? [];
  return held.some((lock) => lock.name === OPEN);
}

function adopt(next) {
  token = next?.token ?? null;
  holdOpen(Boolean(token));
  if (token) {
    try { localStorage.setItem(RETURNING, '1'); } catch { /* storage blocked */ }
  }
  const user = next?.user ?? null;
  const changed = ['id', 'name', 'role', 'emailVerified', 'hasPassword'].some((key) => user?.[key] !== current?.user[key]);
  if (changed) current = user && { user };
  const now = token ? 'in' : 'out';
  if (changed || now !== status) {
    status = now;
    announce();
  }
  clearTimeout(timer);
  if (!token) return;
  // Renew a minute before it expires.
  const { exp } = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
  timer = setTimeout(renew, Math.min(Math.max(exp * 1000 - Date.now() - 60_000, 5_000), 2 ** 31 - 1));
}

/** @param {string} path @param {{ body?: any, method?: string }} [options] */
async function request(path, { body, method } = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method: method ?? (body ? 'POST' : 'GET'),
      headers: {
        ...(body && { 'content-type': 'application/json' }),
        ...(token && { authorization: `Bearer ${token}` }),
      },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new Error(t('common.offline'));
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = data.code && has(`error.${data.code}`) ? t(`error.${data.code}`, data.vars) : data.error;
    throw Object.assign(new Error(message || t('common.requestFailed')), { status: res.status });
  }
  return data;
}

// One tab at a time, so two never spend the same refresh token.
const exclusively = (work) => (navigator.locks ? navigator.locks.request('krik-session', work) : work());

/**
 * Gets a new access token from the cookie. A network failure changes nothing. A cookie left
 * from before the site was closed is not used: its session is ended instead.
 */
export function renew() {
  renewal ??= exclusively(async () => {
    try {
      if (!token) {
        if (!(await stillOpen())) {
          // Without locks (plain http on a network address) another tab may be using it, unseen.
          if (navigator.locks) await request('/auth/logout', { method: 'POST' });
          adopt(null);
          return;
        }
        holdOpen(true); // already, so a second tab opened while we ask finds us
      }
      adopt(await request('/auth/refresh', { method: 'POST' }));
    } catch (e) {
      if (e.status === 401 || e.status === 403) adopt(null);
      else if (!token) {
        status = 'offline';
        announce();
      }
    }
  }).finally(() => { renewal = null; });
  return renewal;
}

// Signing in or out in one tab is passed on to the others at once.
const others = typeof BroadcastChannel === 'function' ? new BroadcastChannel('krik-session') : null;
if (others) {
  others.onmessage = ({ data }) => {
    // In turn with renewals, so that one already under way cannot undo it.
    if (data === 'signed-out') exclusively(async () => adopt(null));
    if (data === 'signed-in') {
      holdOpen(true); // the tab that sent this has the site open
      renew();
    }
  };
}

/** After signing out on purpose: the next visit is not sent to the login page. */
function signedOut() {
  adopt(null);
  forgetReturning();
  others?.postMessage('signed-out');
}

const OWN_TOKEN = new Set(['/auth/refresh', '/auth/login', '/auth/signup']);

/** @param {string} path @param {{ body?: any, method?: string }} [options] @returns {Promise<any>} */
export async function api(path, options) {
  try {
    return await request(path, options);
  } catch (e) {
    if (e.status !== 401 || !token || OWN_TOKEN.has(path)) throw e;
    await renew(); // the access token may simply have run out
    if (!token) throw e;
    return request(path, options);
  }
}


/** `mode` is 'login' or 'signup'. */
export function signIn(mode, body) {
  // In turn with renewals: ending a leftover session must not clear the cookie just set.
  return exclusively(async () => {
    const result = await request(`/auth/${mode}`, { body });
    adopt(result);
    others?.postMessage('signed-in');
    return result;
  });
}

export async function signOut({ everywhere = false } = {}) {
  try {
    await api(everywhere ? '/auth/logout-all' : '/auth/logout', { method: 'POST' });
  } catch (e) {
    if (e.status !== 401) throw e; // offline: still signed in, so say so
  }
  signedOut();
}

export const updateUser = (user) => adopt({ token, user });

export async function confirmEmail(linkToken) {
  await api('/auth/verify', { body: { token: linkToken } });
  await renewal; // one already under way would still say "not confirmed"
  await renew();
}

export async function deleteAccount(passwordOrConfirm) {
  const body = typeof passwordOrConfirm === 'object' ? passwordOrConfirm : { password: passwordOrConfirm };
  await api('/me', { method: 'DELETE', body });
  signedOut();
}

let providersPromise = null;
export function authProviders() {
  providersPromise ??= request('/auth/providers').catch(() => ({ google: false }));
  return providersPromise;
}

export function startGoogleSignIn(next = '/') {
  holdOpen(true);
  const target = typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') ? next : '/';
  location.assign(`/api/auth/google?next=${encodeURIComponent(target)}`);
}
