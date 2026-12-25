// The app as an installed app: offering to install it, and noticing a new version.
import { useSyncExternalStore } from 'react';

const listeners = new Set();
let state = { install: null, waiting: null };
const set = (change) => {
  state = { ...state, ...change };
  listeners.forEach((listener) => listener());
};

export const usePwa = () => useSyncExternalStore((listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
}, () => state);

// The browser may offer this before the app has drawn anything, so listen from the start.
addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  set({ install: event });
});
addEventListener('appinstalled', () => set({ install: null }));

export async function install() {
  const offer = state.install;
  set({ install: null });
  await offer.prompt();
}

export function registerWorker() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js').then((registration) => {
    // A worker waiting behind a running one is a new version; the first ever one is not.
    const check = () => registration.waiting && navigator.serviceWorker.controller && set({ waiting: registration.waiting });
    check();
    registration.addEventListener('updatefound', () => registration.installing?.addEventListener('statechange', check));
    setInterval(() => registration.update().catch(() => {}), 60 * 60_000); // for tabs left open all day
  }).catch((err) => console.warn('service worker:', err.message));
}

/** Lets the new version take over, then reloads onto it. */
export function applyUpdate() {
  navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
  state.waiting.postMessage('skip-waiting');
}
