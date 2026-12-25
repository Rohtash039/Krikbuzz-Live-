// Many fans on one match: how late balls and chat arrive, and what happens when everyone drops
// and comes back together. Each fan does what the page does: fetch the scorecard, open the
// socket, then fetch summaries, chat and the leaderboard. run-scale.js runs this in a container
// against a server held to a small host's size.
//   BASE=http://localhost:3000 CLIENTS=1000 node tests/load/scale.js
import { fork } from 'node:child_process';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const env = process.env;
const BASE = (env.BASE || 'http://localhost:3000').replace(/\/$/, '');
const CLIENTS = Number(env.CLIENTS || 1000);
const PROCESSES = Math.min(Number(env.PROCESSES || 4), CLIENTS);
const RAMP = Number(env.RAMP || 100); // new fans per second
const STEADY = Number(env.STEADY || 40); // seconds in each measured stretch
const CHAT_RATE = Number(env.CHAT_RATE ?? 2); // messages per second, over all senders
const SIGNUP_RATE = Number(env.SIGNUP_RATE ?? 1); // signups per second from this one address
// 'new' behaves as the page does now; 'old' as it did before Phase 5 (and as any other client may).
const OLD = env.CLIENT === 'old';
const BEHIND = Number(env.BEHIND_SHARE ?? 0.1); // share that returns having missed everything
// How long the page waits to reconnect: `attempt` counts the failures in a row.
const retryIn = OLD
  ? (attempt) => Math.min(500 * 2 ** attempt, 8000) + Math.random() * 500
  : (attempt) => 250 + Math.random() * Math.min(1000 * 2 ** attempt, 15_000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LIMIT = 60_000;

const histogram = () => new Array(LIMIT + 1).fill(0);
const record = (h, ms) => { h[Math.min(Math.max(Math.round(ms), 0), LIMIT)]++; };
const merge = (into, from) => from.forEach((n, i) => { into[i] += n; });

function summary(h) {
  const count = h.reduce((a, b) => a + b, 0);
  const at = (share) => {
    let seen = 0;
    return h.findIndex((n) => (seen += n) >= count * share);
  };
  return count ? { count, p50: at(0.5), p99: at(0.99), max: h.findLastIndex((n) => n > 0) } : { count };
}

// ---------------------------------------------------------------- one process of fans

async function fans({ count, rate }) {
  const stats = {
    connect: histogram(), steady: histogram(), recovery: histogram(), back: histogram(),
    http: histogram(), chat: histogram(),
    gaps: 0, lost: 0, snapshots: 0, httpErrors: 0, ready: 0,
  };
  const lag = monitorEventLoopDelay({ resolution: 10 });
  let phase = 'connect';
  let over = false;

  async function get(path) {
    const began = Date.now();
    try {
      const res = await fetch(`${BASE}/api/matches/demo${path}`, { signal: AbortSignal.timeout(30_000) });
      const body = await res.text();
      if (!res.ok) throw new Error(String(res.status));
      record(stats.http, Date.now() - began);
      return body;
    } catch {
      stats.httpErrors++;
      return null;
    }
  }

  function connect(fan) {
    const since = fan.resume === null ? '' : `&since=${fan.resume}`;
    const ws = new WebSocket(`${BASE.replace(/^http/, 'ws')}/ws?matchId=demo${since}${OLD ? '' : '&v=2'}`);
    fan.ws = ws;
    let live = false;
    const began = Date.now();
    ws.on('error', () => {});
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw);
      if (msg.type === 'ball') {
        if (fan.last !== null && msg.seq !== fan.last + 1) stats.gaps++;
        fan.last = msg.seq;
        if (live) record(phase === 'steady' ? stats.steady : stats.recovery, Date.now() - msg.ts);
      } else if (msg.type === 'ready') {
        live = true;
        if (fan.droppedAt) record(stats.back, Date.now() - fan.droppedAt);
        else record(stats.connect, Date.now() - began);
        if (!fan.ready) stats.ready++;
        fan.ready = true;
        fan.droppedAt = null;
        const extras = () => Promise.all([get('/summaries'), get('/chat'), get('/leaderboard')]);
        // Coming back, the page now waits up to 3s, so that not everyone asks at once, and asks once.
        if (OLD || !fan.returning) extras();
        else setTimeout(() => get('/catch-up'), Math.random() * 3000);
        fan.returning = true;
        fan.attempt = 0;
      } else if (msg.type === 'snapshot') {
        stats.snapshots++;
        fan.last = msg.lastSeq;
      } else if (phase === 'steady' && (msg.type === 'chat' || msg.type === 'chat_batch')) {
        for (const { text } of msg.messages ?? [msg]) {
          const sent = /\[(\d+)\]/.exec(text)?.[1];
          if (sent) record(stats.chat, Date.now() - Number(sent));
        }
      }
    });
    ws.on('close', () => {
      if (fan.ws !== ws || over) return;
      stats.lost++; // dropped by the server or the network, not by this test
      fan.resume = fan.last;
      setTimeout(() => connect(fan), retryIn(fan.attempt++));
    });
  }

  async function arrive(fan) {
    const snapshot = await get('/scorecard');
    if (snapshot) fan.last = JSON.parse(snapshot).lastSeq;
    fan.resume = fan.last;
    connect(fan);
  }

  const all = Array.from({ length: count }, () => ({ last: null, resume: null, ready: false, attempt: 0 }));
  process.on('message', (command) => {
    if (command === 'steady') {
      phase = 'steady';
      lag.enable();
    } else if (command === 'drop') {
      phase = 'recovery';
      for (const fan of all) {
        const old = fan.ws;
        fan.ws = null;
        fan.droppedAt = Date.now();
        old?.terminate();
        fan.attempt = 0;
        setTimeout(() => {
          fan.resume = Math.random() < BEHIND ? 0 : fan.last;
          if (fan.resume === 0) fan.last = null;
          connect(fan);
        }, retryIn(0));
      }
    } else if (command === 'stop') {
      over = true;
      const behind = all.filter((f) => !f.ready || f.droppedAt).length;
      process.send({ done: { ...stats, behind, lagP99: lag.percentile(99) / 1e6 } }, () => process.exit(0));
    }
  });

  for (const [i, fan] of all.entries()) {
    arrive(fan);
    if ((i + 1) % Math.max(1, Math.round(rate / 10)) === 0) await sleep(100);
  }
  const deadline = Date.now() + 60_000;
  while (stats.ready < count && Date.now() < deadline) await sleep(200);
  process.send({ connected: stats.ready });
}

// ---------------------------------------------------------------- the run

async function post(path, body, token) {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const account = (name) => post('/api/auth/signup', { email: `${name}-${Date.now()}@load.test`, password: 'secret123', name: 'load' });

async function main() {
  // Enough senders that none of them meets the 5-per-10-seconds chat limit.
  const tokens = [];
  for (let i = 0; i < Math.ceil(CHAT_RATE * 3); i++) tokens.push((await account(`chat${i}`)).body.token);

  const children = Array.from({ length: PROCESSES }, (_, i) => {
    const count = Math.floor(CLIENTS / PROCESSES) + (i < CLIENTS % PROCESSES ? 1 : 0);
    const child = fork(fileURLToPath(import.meta.url), { env: { ...env, FANS: JSON.stringify({ count, rate: RAMP / PROCESSES }) } });
    const next = (key) => new Promise((resolve) => {
      const listen = (m) => {
        if (!(key in m)) return;
        child.off('message', listen);
        resolve(m[key]);
      };
      child.on('message', listen);
    });
    return { child, connected: next('connected'), done: next('done') };
  });
  const tell = (command) => children.forEach(({ child }) => child.send(command));

  const began = Date.now();
  const connected = (await Promise.all(children.map((c) => c.connected))).reduce((a, b) => a + b, 0);
  console.error(`${connected}/${CLIENTS} fans connected in ${Math.round((Date.now() - began) / 1000)}s`);

  const chat = {};
  const signups = {};
  const signupTimes = histogram();
  const count = (tally, status) => { tally[status] = (tally[status] ?? 0) + 1; };
  const timers = [];
  let n = 0;
  tell('steady');
  if (CHAT_RATE) {
    timers.push(setInterval(() => {
      post('/api/matches/demo/chat', { text: `what a shot [${Date.now()}]` }, tokens[n++ % tokens.length])
        .then((r) => count(chat, r.status), () => count(chat, 'failed'));
    }, 1000 / CHAT_RATE));
  }
  if (SIGNUP_RATE) {
    timers.push(setInterval(() => {
      const start = Date.now();
      account(`s${n++}`).then((r) => { count(signups, r.status); record(signupTimes, Date.now() - start); }, () => count(signups, 'failed'));
    }, 1000 / SIGNUP_RATE));
  }
  await sleep(STEADY * 1000);
  tell('drop');
  await sleep(STEADY * 1000);
  timers.forEach(clearInterval);
  tell('stop');

  const results = await Promise.all(children.map((c) => c.done));
  const total = (key) => results.reduce((sum, r) => sum + r[key], 0);
  const combined = (key) => {
    const h = histogram();
    results.forEach((r) => merge(h, r[key]));
    return summary(h);
  };
  console.log(JSON.stringify({
    client: OLD ? 'old' : 'new',
    clients: CLIENTS,
    connected,
    connectMs: combined('connect'),
    steadyBallDelayMs: combined('steady'),
    steadyChatDelayMs: combined('chat'),
    massReconnect: { backMs: combined('back'), ballDelayMs: combined('recovery'), notBack: total('behind') },
    httpMs: combined('http'),
    httpErrors: total('httpErrors'),
    ballGaps: total('gaps'),
    droppedByServer: total('lost'),
    snapshots: total('snapshots'),
    chatStatuses: chat,
    signupStatuses: signups,
    signupMs: summary(signupTimes),
    generatorLagP99Ms: Math.round(Math.max(...results.map((r) => r.lagP99))),
  }));
  process.exit(0);
}

if (env.FANS) await fans(JSON.parse(env.FANS));
else await main();
