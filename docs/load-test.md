# Load test

Measured on 26 December 2026.

## What was run

- **Machine:** Intel i5-11400H (6 cores, 12 threads), 16 GB, Windows 11, Docker Desktop.
- **Server:** one container held to **1 CPU** or **0.1 CPU** (Render's free plan), 512 MB.
  Postgres ran beside it on the same machine, without a limit.
- **Fans:** a second container, four processes. Each fan does what the page does: fetches the
  scorecard, opens the socket, then fetches the rest. Its own delay stayed about 11 ms (p99).
- **Traffic:** a ball every 2 s, 2 chat messages a second, 1 signup a second from the same address.
- **Stages:** fans arrive at 100 a second; 40 s steady; then every socket is dropped at once, and
  10% of fans come back having missed everything; 40 s more.

"Before" is the Phase 4 code with a fan that behaves as the old page did; "after" is Phase 5.

```
docker build -t krik-load:after .
node tests/load/run-scale.js --image krik-load:after --cpus 1 --clients 50,1000,5000
```

## 1 CPU

| Fans | Ball delay p99, before → after | Slowest 1% back after the drop | Not back after 40 s | Failed requests |
|---|---|---|---|---|
| 50 | 4 → 3 ms | 1.0 → 1.2 s | 0 → 0 | 0 → 0 |
| 1,000 | 37 → 39 ms | 6.3 → 1.4 s | 0 → 0 | 0 → 0 |
| 5,000 | 236 → 193 ms | 38 → 10 s | **254 → 0** | 140 → 0 |
| 10,000 | — → 273 ms | — → 39 s | — → 71 | — → 405 |

## 0.1 CPU

| Fans | Ball delay p99, before → after | Chat delay p99 | Not back after 40 s | Failed requests |
|---|---|---|---|---|
| 50 | 3 → 100 ms | 0.3 → 0.4 s | 0 → 0 | 0 → 0 |
| 500 | 800 → 605–698 ms | 12 → 8–9 s | **209 → 0** | 450 → 0–222 |
| 1,000 | 1.3 → 0.8–1.6 s | 28 → 6–15 s | **748 → 0** | 666 → 308–330 |
| 5,000 | — → over the limit: only 2,067 ever connected | | | |

500 fans with no signups and one chat message every 2 s: ball p99 **169 ms**, chat p99 136 ms.

Where a range is given, two runs differed by that much: a server this busy is not repeatable.
The 100 ms at 50 fans is one slice of the container's CPU quota; the earlier run missed it.

## The limit

- **1 CPU:** balls stayed under 0.3 s up to 10,000 fans. Recovering from everyone dropping at once
  is acceptable to about **5,000**, which is the default `WS_MAX_CONNECTIONS`.
- **0.1 CPU:** comfortable to about **500 watching**; past about 1,000 balls take over a second.
  `render.yaml` caps the free plan at 1,000.
- The cap keeps balls flowing to those already connected, but a tenth of a core cannot also turn
  away thousands of others who keep retrying: their attempts alone overload it. More fans need more
  CPU or more instances (`ROLE=web` behind Redis).

## Where the time goes

A CPU profile at 5,000 fans (`--profile <folder>` on `run-scale.js`):

- About half is writing to sockets: every message to every fan is one write. Balls are never
  delayed or merged; chat is batched when it bursts.
- Password hashing costs 41 ms of a full core, so on 0.1 CPU **one signup a second takes about 40%
  of the server**. It is left that strong on purpose.

Fixed because of these measurements:

| Found | Change | Effect |
|---|---|---|
| Node's connection queue (511) overflowed on a mass reconnect | backlog 4096 | 96 failed connections and 159 failed requests → 0 |
| A returning fan made three requests | one `catch-up` request | slowest 1% back in 10 s instead of 20 s (5,000, 1 CPU) |
| The 104 KB scorecard was compressed again for every fan | compressed once per ball | typical page request 5 s → 0.1 s (500, 0.1 CPU) |

## Not measured

A real network, Render itself, or a hosted database (each ball is written in several round trips,
so distance to the database adds to its delay). Signups and fans came from one address.
