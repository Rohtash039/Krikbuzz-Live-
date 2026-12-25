// 50 sockets on one match: every ball reaches every client, in order, within 1s, while
// signups hammer the server. Half the clients drop and reconnect to prove replay.
//   BASE_URL=https://your-app.onrender.com node tests/load/fifty-clients.js
import WebSocket from 'ws';

const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const CLIENTS = Number(process.env.CLIENTS || 50);
const SECONDS = Number(process.env.SECONDS || 30);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const arrivals = new Map(); // seq -> arrival times
let running = true;
const signed = {}; // signup status -> count

function client(id) {
  const self = { id, last: null, gaps: 0, received: 0, replayed: new Set() };
  self.connect = () => new Promise((resolve, reject) => {
    // SINCE=0 makes every client replay the whole retained history on connect.
    const from = self.last ?? process.env.SINCE ?? null;
    const since = from === null ? '' : `&since=${from}`;
    self.ws = new WebSocket(`${BASE.replace(/^http/, 'ws')}/ws?matchId=demo${since}`);
    let replaying = from !== null;
    self.ws.on('error', reject);
    self.ws.on('message', (raw) => {
      const msg = JSON.parse(raw);
      if (msg.type === 'ready') { replaying = false; return resolve(); }
      if (msg.type !== 'ball') return;
      if (self.last !== null && msg.seq !== self.last + 1) self.gaps++;
      self.last = msg.seq;
      self.received++;
      if (replaying) return;
      if (!arrivals.has(msg.seq)) arrivals.set(msg.seq, { sent: msg.ts, times: [] });
      arrivals.get(msg.seq).times.push(Date.now());
    });
  });
  return self;
}

async function signups() {
  let n = 0;
  while (running) {
    await Promise.all(Array.from({ length: 5 }, () => fetch(`${BASE}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: `load-${Date.now()}-${n++}@test.local`, password: 'secret123', name: 'load' }),
    }).then((res) => res.status, () => 'network error')
      .then((status) => { signed[status] = (signed[status] ?? 0) + 1; })));
    await sleep(1000);
  }
}

const clients = Array.from({ length: CLIENTS }, (_, i) => client(i));
const began = Date.now();
await Promise.all(clients.map((c) => c.connect()));
console.log(`${CLIENTS} clients connected to ${BASE} in ${Date.now() - began}ms; running for ${SECONDS}s`);
const load = signups();

await sleep((SECONDS * 1000) / 3);
const dropped = clients.filter((c) => c.id % 2);
dropped.forEach((c) => c.ws.close());
await sleep((SECONDS * 1000) / 3);
await Promise.all(dropped.map((c) => c.connect()));
await sleep((SECONDS * 1000) / 3);
running = false;
await load;
await sleep(1500);
clients.forEach((c) => c.ws.close());

// Spread is measured on one clock; server-to-client delay also depends on clock sync.
const full = [...arrivals.values()].filter((a) => a.times.length === CLIENTS);
const spread = Math.max(...full.map((a) => Math.max(...a.times) - Math.min(...a.times)));
const delays = [...arrivals.values()].flatMap((a) => a.times.map((t) => t - a.sent)).sort((a, b) => a - b);
const gaps = clients.reduce((n, c) => n + c.gaps, 0);
const lasts = new Set(clients.map((c) => c.last));
const counts = clients.map((c) => c.received);
if (!full.length) console.log('no ball reached every client');

console.log({
  balls: arrivals.size,
  deliveredToAll: full.length,
  receivedPerClient: `${Math.min(...counts)}-${Math.max(...counts)}`,
  gapsOrDuplicates: gaps,
  spreadMs: spread,
  delayMsP50: delays[Math.floor(delays.length / 2)],
  delayMsP99: delays[Math.floor(delays.length * 0.99)],
  delayMsMax: delays.at(-1),
  signups: signed,
});

const ok = gaps === 0 && Object.keys(signed).join() === '200' && spread < 1000 && full.length > 0 && Math.max(...lasts) - Math.min(...lasts) <= 1;
console.log(ok ? 'PASS' : 'FAIL');
process.exit(ok ? 0 : 1);
