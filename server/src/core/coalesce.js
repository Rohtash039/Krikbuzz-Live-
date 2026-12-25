import { report } from '../log.js';
/**
 * Calls `work(key)` at once, then at most once every `ms` for that key: calls in between become
 * one more at the end of the window, so the last change is never missed.
 */
export function coalesce(work, ms) {
  const windows = new Map(); // key -> whether something arrived during it
  const run = (key) => {
    windows.set(key, false);
    setTimeout(() => {
      if (windows.get(key)) run(key);
      else windows.delete(key);
    }, ms).unref();
    Promise.resolve(work(key)).catch(report('coalesced work'));
  };
  return (key) => {
    if (windows.has(key)) windows.set(key, true);
    else run(key);
  };
}
