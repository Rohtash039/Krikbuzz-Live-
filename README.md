# Krikbuzz Live

A real-time cricket match centre: ball-by-ball scores over WebSocket, over-run predictions, fan chat with AI moderation, AI commentary and "Ask the match". An always-live T20 demo match (id `demo`) bowls a ball every 2 seconds and loops forever. Teams and players are fictional.

**Live link:** _add after deploying_

## Features

| Requirement | Where |
|---|---|
| M1 Auth and roles (fan, admin) | `server/src/auth.js`, `routes/auth.js` |
| M2 Sequenced balls and scorecard | `shared/scorecard.js`, `sim/writer.js` |
| M3 WebSocket fan-out and replay | `realtime/hub.js`, `client/src/useMatch.js` |
| M4 Predictions and leaderboard | `core/predictions.js` |
| M5 Chat, rate limit, moderation | `routes/matches.js`, `core/ratelimit.js`, `ai/moderation.js` |
| M6 Commentary and Ask | `ai/commentary.js`, `ai/ask.js` |
| M7 Mobile UI, states, accessibility | `client/src` |
| G1 Two instances with Redis | `realtime/bus.js`, `docker-compose.yml` |
| G2 Innings summary | `ai/summary.js` |
| Bonus: wicket push, offline PWA, voice Ask | `push.js`, `client/public/sw.js`, `components/Ask.jsx` |

## The interface

- **Scoreboard:** team crests and colours, live chase meter, batters, bowler and this over, with short bursts for fours, sixes and wickets (off when reduced motion is set).
- **Match views:** commentary grouped by over with wicket and boundary filters, full scorecard with sharing, and charts (run race, runs per over, head to head) with a table view.
- **Fan zone:** predictions with a lock countdown and podium, chat, and Ask. A side rail on wide screens; a bottom bar on phones.
- **Match control:** signed-in admins get buttons for `/simulate`.

Layout and colour live in `client/src/styles`; the six teams' identities in `client/src/lib/teams.js`.

## Run locally

Needs Node 22+ and Docker.

```bash
docker compose up -d postgres redis
cp .env.example .env          # set ADMIN_PASSWORD, and GROQ_API_KEY for AI
npm install
npm run build && npm start    # http://localhost:3000
```

For UI work, run `npm run dev` and `npm run dev:client` in two terminals.

## Test

```bash
npm test                       # unit tests, no services needed
npm run test:contract          # against BASE_URL (default localhost:3000)
npm run test:load              # 50 sockets, delivery spread and reconnect replay

docker compose --profile scale up --build -d   # 2 instances + nginx on :8088
npm run test:scale
```

To check the live deployment: `BASE_URL=https://your-app.onrender.com npm run test:load`.

## Deploy (Render + Supabase)

1. Create a Supabase project in Singapore and copy the **session pooler** connection string (port 5432). The simulator's advisory lock does not work through the transaction pooler.
2. Push this repo to GitHub. In Render, choose **New > Blueprint** and select it; `render.yaml` sets everything up.
3. Enter `DATABASE_URL`, `GROQ_API_KEY`, `ADMIN_EMAIL` and `ADMIN_PASSWORD` when asked. Tables are created on boot.
4. Add an uptime monitor on `/api/health` every 5 minutes: free Render services sleep after 15 idle minutes.
5. Fill the commentary cache before a demo. The server does this on boot; `npm run warm` does it from your machine.

## API

| Method and path | Auth | Notes |
|---|---|---|
| `GET /api/health` | | `{"status":"ok"}` |
| `POST /api/auth/signup`, `/login` | | `{token, user}`; `GET /api/auth/me` |
| `GET /api/matches`, `/:id`, `/:id/scorecard` | | Includes `openPrediction` |
| `GET /api/matches/:id/balls?since=<seq>` | | Every retained ball after `seq` |
| `WS /ws?matchId=<id>&since=<seq>` | | `type`: `ball`, `ready`, `commentary`, `chat`, `leaderboard`, `summary` |
| `POST /api/matches/:id/predictions` | fan | `{innings, over, bucket, run?}`; 409 if locked or repeated. `run` (from `openPrediction`) targets the next match |
| `GET /api/matches/:id/predictions` | fan | Your own |
| `GET /api/matches/:id/leaderboard` | | |
| `GET`, `POST /api/matches/:id/chat` | POST: fan | 429 over 5 per 10s, 422 if abusive |
| `POST /api/matches/:id/ask` | | `{question}` → `{answer, answered}` |
| `GET /api/matches/:id/summaries` | | Last innings summaries |
| `POST /api/matches/:id/simulate` | admin | `{count?, runs?, extraType?, wicket?}` |
| `GET .../push-key`, `POST`/`DELETE .../push` | | Wicket notifications |

Overs are numbered from 1.

## Design

```
simulator ─▶ writer ─▶ Postgres (one transaction: ball, match row, settle predictions)
                 └──▶ bus (memory or Redis) ─▶ each instance's store ─▶ WebSocket room
```

- **One write path.** The loop and `/simulate` both go through `sim/writer.js`. A ball is committed before anyone sees it, so a fan never holds a ball the database lacks.
- **One simulator.** A Postgres advisory lock elects it; other instances follow and take over if it goes away.
- **One scorecard.** A pure reducer shared by server, simulator and browser.
- **Loops.** `seq` only increases. Each pass of the demo match is a new `run`; the last 5 are kept. The leaderboard is cumulative.

### Predictions

Any over that has not started can be predicted. The ball writer locks the match row, and the prediction insert takes a share lock on it, so an over cannot start halfway through a prediction. A unique key allows one per fan per over. 10 points for the right bucket, 3 for the neighbouring one. An over never bowled is void; one cut short by the end of an innings is scored on the runs made.

## Walkthrough

### How does a reconnecting fan get missed balls?

The client remembers the last `seq` it applied and reconnects with `?since=<seq>`. The server sends every later ball from memory and then adds the socket to the room, in one synchronous block, so no live ball can slip between replay and live. Each socket also tracks its last sent `seq`, which drops duplicates. The client ignores any `seq` it has seen.

### How is the AI stopped from inventing stats?

- **Ask:** the LLM never writes an answer. Code computes every number and words the reply. Rules map common questions to a fixed set of queries; the LLM only helps pick one of those queries for unusual wording, and its choice is validated. Anything else is refused.
- **Commentary:** the prompt holds only that ball's facts. A line containing another number, another player, or a six, four or wicket that did not happen is thrown away and the template line stays.
- **Summaries:** code chooses the three highlights; a rewording that changes a number or name is rejected.

The checks are heuristic for free text: they catch invented numbers, names and outcomes, not every possible embellishment of tone.

### AI quota and failure

Free LLM tiers allow far fewer calls than there are balls (a ball every 2s is over 40,000 a day). So every ball gets a template line instantly, LLM lines are generated 10 at a time and cached by a hash of the ball's facts, and the demo cycles 3 seeded matches so the cache is reused for ever. Live generation runs only while someone is watching. Moderation is a local English and Hinglish blocklist first, then the LLM with an 800ms limit; without the LLM the blocklist still applies, so subtler abuse gets through.

### What breaks first at 100,000 fans?

1. **WebSocket fan-out CPU and memory on one process.** Each ball means 100,000 socket writes; one Node core manages perhaps tens of thousands within the budget. Fix: many stateless gateway instances behind a load balancer, fed by Redis (the bus already supports this), with the simulator as a separate worker.
2. **Reconnect storms.** A network blip makes everyone replay at once. Replay comes from memory, but needs jittered backoff (present), connection admission limits and a CDN-cached balls endpoint.
3. **Database writes from fans.** Predictions spike before each over and chat spikes on wickets; every login hashes a password. Fix: queue and batch writes, pool connections, add read replicas, keep the leaderboard in a Redis sorted set instead of aggregating on read.
4. **Chat fan-out.** It grows with fans squared. Fix: shard rooms, sample or batch messages.
5. **Moderation quota**, which is exhausted long before any server.

## Limits of the free deployment

- Render free runs one instance, so G1 is demonstrated locally with Docker.
- The service sleeps without the uptime monitor, and a redeploy pauses balls for a few seconds.
- Hosted Postgres connections use TLS without certificate verification unless `DATABASE_CA` is set.
- Voice input needs a browser with the Web Speech API (Chrome, Edge, Safari).
