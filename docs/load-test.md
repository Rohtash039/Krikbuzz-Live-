# Load test

Measured on 25 and 26 December 2026.

## The 50-client test on a server the size of Render's free plan

`tests/load/fifty-clients.js` (50 clients from one address, half dropping and coming back, signups
throughout) against a container held to 0.1 CPU and 512 MB, 60 s a run:

| Code | Runs | Worst ball delivery | Signups | Result |
|---|---|---|---|---|
| With the scaling work | 3 | 101, 196, 298 ms | all 200 | pass |
| Before it | 2 | 190, 492 ms | all 200 | pass |

That script sends five signups and waits for them, which works out at about 1.5 a second. Fired
at a fixed **5 a second** instead, balls still arrived on time (worst 180 ms over three runs) but
**70 to 75% of signups timed out after 30 s**: a password hash costs 41 ms of a full core, so a
tenth of a core manages about two a second. The hash is left that strong on purpose.

### After adding observability and request schemas

Logging, metrics and schemas add work to every request, so the same test was repeated
(`sh tests/load/contract.sh krik-load:after`). It passed every time, with the worst ball at
0.2–0.5 s and all signups succeeding. Signups completed in the minute ranged from 60 to 90;
the image from before the scaling work, run alternately on the same machine, gave 65, 65 and 70, so the spread is the
machine's, not the code's.

## How the larger runs were made

- **Machine:** Intel i5-11400H (6 cores, 12 threads), 16 GB, Windows 11, Docker Desktop.
- **Server:** one container held to **1 CPU** or **0.1 CPU**, 512 MB. Postgres ran beside it on
  the same machine, without a limit.
- **Fans:** a second container, four processes. Each fetches the scorecard, opens the socket, then
  fetches the rest, as the page does. They never download the page itself or its scripts.
  The generator's own delay stayed about 11 ms (p99).
- **Traffic:** a ball every 2 s, 2 chat messages a second, 1 signup a second from one address.
- **Stages:** fans arrive at 100 a second; 40 s steady; then every socket is dropped at once, and
  10% of fans come back having missed everything; 40 s more.

"Before" is the code before the scaling work, with a fan that behaves as the old page did; "after"
includes that work.
Each figure is **one run** unless it says otherwise. A few small later fixes (job expiry, one
cache header) are not in the measured image and are not on these paths.

```
docker build -t krik-load:after .
node tests/load/run-scale.js --image krik-load:after --cpus 1 --clients 50,1000,5000
```

## 1 CPU

| Fans | Ball delay p99, before → after | Slowest 1% back after the drop | Not back after 40 s | Failed requests |
|---|---|---|---|---|
| 50 | 4 → 3 ms | 1.0 → 1.2 s | 0 → 0 | 0 → 0 |
| 1,000 | 37 → 39 ms | 6.3 → 1.4 s | 0 → 0 | 0 → 0 |
| 5,000 | 236 → 193 ms (noise, see below) | 38 → 10 s | **254 → 0** | 140 → 0 |
| 10,000 | not run → 273 ms | not run → 39 s | → 71 | → 405 |

At 5,000 the steady ball delay is not an improvement: other runs gave 171 ms before and 131 to
193 ms after. One "after" run gave **932 ms** (chat 2.8 s); it followed a test run and a repeat
gave 145 ms, so I put it down to the machine being busy, without proof. The real gain is in
recovering from a mass reconnect.

## 0.1 CPU

| Fans | Ball delay p99, before → after | Chat delay p99 | Not back after 40 s | Failed requests |
|---|---|---|---|---|
| 50 | 3 → 100 ms | 0.3 → 0.4 s | 0 → 0 | 0 → 0 |
| 500 | 800 → 605 and 698 ms (2 runs) | 12 → 8 and 9 s | **209 → 0** | 450 → 0 and 222 |
| 1,000 | 1.3 → 0.8 and 1.6 s (2 runs) | 28 → 6 and 15 s | **748 → 0** | 666 → 308 and 330 |
| 5,000 | not comparable: over the limit, only 2,067 ever connected | | | |

The 3 → 100 ms at 50 fans is not a real change: repeated contract runs above put both versions
between 0.1 and 0.5 s at worst. My guess is that 100 ms is one slice of the container's CPU quota.

500 fans with no signups and one chat message every 2 s: ball p99 **169 ms**, chat p99 136 ms.

## The limit

- **1 CPU:** balls stayed under 0.3 s up to 10,000 fans. Recovering from everyone dropping at once
  is acceptable to about **5,000**, the default `WS_MAX_CONNECTIONS`.
- **0.1 CPU:** **500 watching** kept balls under a second (chat was slow while signups ran);
  at 1,000 they took over a second in one of two runs. `render.yaml` caps the free plan at 500.
- The cap keeps balls flowing to those already connected, but a tenth of a core cannot also turn
  away thousands of others who keep retrying: their attempts alone overload it. More fans need
  more CPU or more instances (`ROLE=web` behind Redis).

## Where the time goes

A CPU profile at 5,000 fans (`--profile <folder>` on `run-scale.js`): about half is writing to
sockets, since every message to every fan is one write. Balls are never delayed or merged; chat is
batched when it bursts.

Changed because of these measurements, with everything the runs showed:

| Found | Change | Effect |
|---|---|---|
| Node's connection queue (511) overflowed on a mass reconnect | backlog 4096 | connections dropped 96 → 0. Failed requests did not clearly improve (159, then 0 and 279 in later runs) |
| A returning fan made three requests | one `catch-up` request | slowest 1% back in about 10 s instead of 20 s (5,000, 1 CPU; 3 runs after, 2 before) |
| The 104 KB scorecard was compressed again for every fan | compressed once per ball | typical page request 5 s → 0.1 s (500, 0.1 CPU). The same two runs got worse elsewhere (failed requests 0 → 222, slowest reconnect 5.6 → 12.9 s), so at that size only the typical request clearly gained |

## Not measured

A real network, Render itself, or a hosted database (each ball is written in several round trips,
so distance to the database adds to its delay). Signups and fans came from one address.
