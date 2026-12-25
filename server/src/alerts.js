// Says when the demo stops bowling. It reads only this process's memory, so a database that is
// down, the likeliest cause, cannot silence it. A process that has died cannot say anything:
// for that, point an outside monitor at /api/ready.
import { log } from './log.js';
import { BRAND } from '../../shared/brand.js';

/**
 * Returns check(). `lastBallAt()` is when the newest ball was bowled, or null. One message when
 * it goes quiet, one when it comes back, and no second alarm within `quietMs` of the first.
 */
export function ballWatch({ lastBallAt, notify, afterMs = 10_000, graceMs = 60_000, quietMs = 5 * 60_000, now = Date.now }) {
  const started = now();
  let down = false;
  let alarmed = -Infinity;
  return function check() {
    const at = now();
    const last = lastBallAt();
    const silent = at - (last ?? started);
    if (silent > afterMs && at - started > graceMs) {
      if (down || at - alarmed < quietMs) return;
      down = true;
      alarmed = at;
      notify(`${BRAND.name}: no ball for ${Math.round(silent / 1000)} seconds`);
    } else if (down && silent <= afterMs) {
      down = false;
      notify(`${BRAND.name}: balls are flowing again`);
    }
  };
}

/** Logs the alert, and posts it to a Discord or Slack webhook if one is given. */
export function alerter(webhookUrl) {
  return async function notify(text) {
    log.warn('alert', { alert: text });
    if (!webhookUrl) return;
    try {
      // Discord reads `content`; Slack and most others read `text`.
      const discord = /(^|\.)discord(app)?\.com$/.test(new URL(webhookUrl).hostname);
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(discord ? { content: text } : { text }),
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) log.warn('alert not delivered', { status: res.status });
    } catch (err) {
      log.warn('alert not delivered', { error: err.name }); // the message could hold the address
    }
  };
}
