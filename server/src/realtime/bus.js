// Fan-out between instances. Without REDIS_URL it is a local event emitter.
import { EventEmitter } from 'node:events';
import { Redis } from 'ioredis';
import { config } from '../config.js';

const CHANNEL = 'krikbuzz';
const local = new EventEmitter();
/** @type {Redis | null} */
let publisher = null;
/** @type {Redis | null} */
let subscriber = null;

/** @type {Redis | null} */
export let redis = null;

export function startBus() {
  if (!config.redisUrl) return;
  publisher = redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 1 });
  subscriber = new Redis(config.redisUrl);
  for (const client of [publisher, subscriber]) {
    client.on('error', (err) => console.error('redis:', err.message));
  }
  subscriber.subscribe(CHANNEL).catch((err) => console.error('redis subscribe:', err.message));
  subscriber.on('message', (_, raw) => local.emit('message', JSON.parse(raw)));
}

export const onMessage = (fn) => local.on('message', fn);

export async function publish(message) {
  if (publisher) {
    try {
      await publisher.publish(CHANNEL, JSON.stringify(message));
      return;
    } catch (err) {
      console.error('redis publish failed, delivering locally:', err.message);
    }
  }
  local.emit('message', message);
}

export async function stopBus() {
  publisher?.disconnect();
  subscriber?.disconnect();
}
