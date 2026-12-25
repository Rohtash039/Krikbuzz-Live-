// Public reads that many fans make at the same moment. Kept for about a second, and dropped as
// soon as the server hears that they changed.
import { shared } from './core/cache.js';
import { config } from './config.js';

export const reads = shared(config.readCacheMs);

const CHAT = new Set(['chat', 'chat_removed', 'chat_reaction', 'chat_settings']);

/** Called for every message on the bus, so it works across instances too. */
export function forgetReads({ type, matchId }) {
  if (CHAT.has(type)) reads.forget(`chat:${matchId}:`);
  else if (type === 'scored') reads.forget(`board:${matchId}:`);
  else if (type === 'summary') reads.forget(`summaries:${matchId}:`);
  else if (type === 'ball' || type === 'match_changed') reads.forget('lists:');
}
