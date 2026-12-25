// Prometheus metrics. Counters are bumped where things happen; gauges (ops.js) read the current
// state when scraped, so they cost nothing in between.
import client from 'prom-client';

export const registry = new client.Registry();
client.collectDefaultMetrics({ register: registry }); // memory, CPU, event loop delay

const make = (Kind, options) => new Kind({ registers: [registry], ...options });

export const httpSeconds = make(client.Histogram, {
  name: 'krik_http_request_seconds', help: 'Time to answer a request', labelNames: ['method', 'route', 'status'],
  buckets: [0.005, 0.025, 0.1, 0.25, 1, 2.5, 10],
});
export const sendDelay = make(client.Histogram, {
  name: 'krik_ball_send_delay_seconds', help: 'From a ball being committed to it being written to every socket here',
  buckets: [0.005, 0.025, 0.1, 0.25, 0.5, 1, 2.5, 5],
});
export const socketsOpened = make(client.Counter, {
  name: 'krik_ws_connections_total', help: 'Sockets accepted', labelNames: ['reconnect'],
});
export const socketsRefused = make(client.Counter, {
  name: 'krik_ws_refused_total', help: 'Sockets turned away', labelNames: ['reason'],
});
export const socketsDropped = make(client.Counter, { name: 'krik_ws_dropped_total', help: 'Clients dropped for reading too slowly' });
export const llmCalls = make(client.Counter, {
  name: 'krik_llm_calls_total', help: 'Calls to a language model, and calls held back', labelNames: ['task', 'outcome'],
});
export const moderationResults = make(client.Counter, {
  name: 'krik_moderation_total', help: 'What happened to chat messages', labelNames: ['verdict'],
});

/** A value read at the moment of scraping. */
export function gauge(name, help, labelNames, collect) {
  make(client.Gauge, { name, help, labelNames, async collect() { await collect(this); } });
}
