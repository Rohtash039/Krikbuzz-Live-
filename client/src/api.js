// HTTP and the session. The access token lives only in memory, out of reach of anything that
// reads storage; the HttpOnly cookie gets a new one after a reload or when it runs out.
// A sign-in lasts while the site is open: closing its last tab ends it.

import { has, t } from './i18n/index.js';

let token = null;
let current = null; // { user } while signed in
let renewal = null;
let timer = null;
const listeners = new Set();

export const session = {
  get: () => current,
  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

// The mark survives a reload of this tab. The shared lock, held for as long as a signed-in tab
// lives, tells other tabs that the site is still open. Neither is secret.
const OPEN = 'krik-open';
let release = null;

function holdOpen(signedIn) {
  try {
    if (signedIn) sessionStorage.setItem(OPEN, '1');
    else sessionStorage.removeItem(OPEN);
  } catch { /* storage blocked: a reload will ask for the password again */ }
  if (signedIn === Boolean(release)) return;
  if (!signedIn) {
    release();
    release = null;
    return;
  }
  const closed = new Promise((resolve) => { release = resolve; });
  navigator.locks?.request(OPEN, { mode: 'shared' }, () => closed);
}

async function stillOpen() {
  try {
    if (sessionStorage.getItem(OPEN)) return true;
  } catch { /* storage blocked */ }
  const held = (await navigator.locks?.query())?.held ?? [];
  return held.some((lock) => lock.name === OPEN);
}

function adopt(next) {
  token = next?.token ?? null;
  holdOpen(Boolean(token));
  const user = next?.user ?? null;
  if (['id', 'name', 'role', 'emailVerified'].some((key) => user?.[key] !== current?.user[key])) {
    current = user && { user };
    listeners.forEach((listener) => listener());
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
          return;
        }
        holdOpen(true); // already, so a second tab opened while we ask finds us
      }
      adopt(await request('/auth/refresh', { method: 'POST' }));
    } catch (e) {
      if (e.status === 401 || e.status === 403) adopt(null);
    }
  }).finally(() => { renewal = null; });
  return renewal;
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
    return result;
  });
}

export async function signOut({ everywhere = false } = {}) {
  try {
    await api(everywhere ? '/auth/logout-all' : '/auth/logout', { method: 'POST' });
  } catch (e) {
    if (e.status !== 401) throw e; // offline: still signed in, so say so
  }
  adopt(null);
}

export const updateUser = (user) => adopt({ token, user });

export async function confirmEmail(linkToken) {
  await api('/auth/verify', { body: { token: linkToken } });
  await renewal; // one already under way would still say "not confirmed"
  await renew();
}

export async function deleteAccount(password) {
  await api('/me', { method: 'DELETE', body: { password } });
  adopt(null);
}
