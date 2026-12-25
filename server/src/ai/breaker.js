/**
 * Stops calling something that keeps failing. After `after` failures in a row it opens for
 * `coolMs`; then exactly one call is let through, and its outcome closes or reopens it.
 */
export function breaker({ after = 5, coolMs = 60_000 } = {}) {
  let failures = 0;
  let openUntil = 0;
  let probing = false;
  return {
    /** May a call go out now? Each `true` must be followed by ok(), fail() or release(). */
    allow(now = Date.now()) {
      if (failures < after) return true;
      if (now < openUntil || probing) return false;
      probing = true;
      return true;
    },
    ok() {
      failures = 0;
      probing = false;
    },
    fail(now = Date.now()) {
      failures++;
      probing = false;
      if (failures >= after) openUntil = now + coolMs;
    },
    /** The call was not made, or says nothing about whether the service is working. */
    release() {
      probing = false;
    },
    state: (now = Date.now()) => (failures < after ? 'closed' : now < openUntil ? 'open' : 'trying'),
  };
}
