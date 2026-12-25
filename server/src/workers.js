// The background work: everything that takes from the job queue. Any number of instances may run
// it, since each job is claimed by only one.
import { publish } from './realtime/bus.js';
import { workOnce, repeat } from './core/worker.js';
import { deliverEmails, mailAvailable } from './core/mail.js';
import { deliverNotifications } from './core/notify.js';
import { recheck } from './ai/moderation.js';
import { reword } from './ai/summary.js';
import { writeWicketLine } from './ai/commentary.js';
import { llmEnabled } from './ai/llm.js';
import { config } from './config.js';
import { log } from './log.js';

const WICKET_STALE_MS = 60_000; // the match has moved on
// A rewording that has waited this long (a spent budget) is dropped. Whoever opens the summary
// next asks again, so old requests never use up a new day's calls.
const SUMMARY_STALE_MS = 30 * 60_000;

async function wicketLine({ payload: ball }) {
  if (Date.now() - ball.ts > WICKET_STALE_MS) return;
  const text = await writeWicketLine(ball);
  if (text) await publish({ type: 'commentary', matchId: ball.matchId, ballSeq: ball.seq, text, source: 'ai_live' });
}

/** Returns stop(), which waits for the job in hand. */
export function startWorkers() {
  const loops = [];
  if (llmEnabled()) {
    const onRemove = (matchId, id) => publish({ type: 'chat_removed', matchId, id });
    loops.push(repeat('moderation', () => recheck({ onRemove }), 3000));
    loops.push(repeat('summary', () => workOnce('summary', (job) => (Date.now() - job.createdAt > SUMMARY_STALE_MS ? undefined : reword(job.payload)),
      { batch: 2, each: true, maxAttempts: 4, baseMs: 60_000 }), 2000));
    loops.push(repeat('wicket', () => workOnce('wicket', wicketLine, { batch: 1, each: true, maxAttempts: 2, baseMs: 5000 }), 1000));
  } else {
    log.warn('moderation: no LLM key, so only the local rules apply and nothing is rechecked');
  }
  if (mailAvailable()) loops.push(repeat('email', deliverEmails, 1000));
  else log.warn('email: no provider configured, so verification and password reset are unavailable');
  if (config.pushWorker) loops.push(repeat('push', () => deliverNotifications(), 1000));
  return () => Promise.all(loops.map((stop) => stop()));
}
