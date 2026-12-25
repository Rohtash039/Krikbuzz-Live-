/**
 * Shares one read between everyone who asks within `ttlMs`, including those who ask while it is
 * still running: a whole stand reconnecting costs one query, not thousands. `forget(prefix)`
 * drops what has changed.
 */
export function shared(ttlMs, max = 500) {
  const entries = new Map();
  const get = (key, load) => {
    const hit = entries.get(key);
    if (hit && Date.now() < hit.expires) return hit.value;
    const entry = { expires: Infinity, value: load() };
    entries.set(key, entry);
    if (entries.size > max) entries.delete(entries.keys().next().value);
    entry.value.then(
      () => { entry.expires = Date.now() + ttlMs; },
      () => { if (entries.get(key) === entry) entries.delete(key); }, // a failure is not kept
    );
    return entry.value;
  };
  get.forget = (prefix) => {
    for (const key of entries.keys()) if (key.startsWith(prefix)) entries.delete(key);
  };
  return get;
}
