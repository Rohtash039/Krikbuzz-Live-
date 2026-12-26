# Krikbuzz Live

A real-time cricket match centre: every ball to every fan over a WebSocket, over-run predictions
with leaderboards and private leagues, moderated chat, AI commentary, and "Ask the match". A T20
demo match (id `demo`) bowls a ball every 2 seconds and never stops. Teams and players are
fictional.

**Live link:** _add after deploying_

## What it does

- **Live match:** score, batters, bowler, this over, commentary, scorecard, charts, partnerships,
  key moments, a labelled win estimate and a shareable scorecard image. A fan who loses signal gets
  every missed ball, in order.
- **Predictions:** the runs of the next over (0-5, 6-10, 11+): 10 points exact, 3 next door. Boards
  by match, week and all time; accuracy, streaks, badges; private leagues. Points only, no money.
- **Chat:** a fresh room for each match, replies, reactions, report, block, delete your own. Moderators get a queue with delete,
  mute, short bans and slow mode.
- **AI:** commentary for every ball, innings summaries, and answers that come only from stored data.
- **Alerts:** wickets, innings break, result and match start, by team, with quiet hours.
- **Many matches:** teams, tournaments, points tables, player figures, and a mobile scorer console
  for matches scored by hand, with corrections and undo.
- **Everywhere:** English and Hindi, installable, works offline for the latest score.

## Run it

Needs Node 22+ and Docker.

```bash
docker compose up -d postgres redis
cp .env.example .env          # set ADMIN_EMAIL and ADMIN_PASSWORD, and GROQ_API_KEY for AI
npm install
npm run build && npm start    # http://localhost:3000
```

For interface work, run `npm run dev` and `npm run dev:client` in two terminals. Without an AI key
everything works: commentary and summaries use written lines, and chat is checked by local rules.
Redis is optional.

## Test it

```bash
npm run lint && npm run typecheck
npm test                      # unit tests, no services needed
npm run test:integration      # real Postgres and Redis, throwaway *_test databases
npm run test:regression       # the contract, 50 clients, two instances
npm run test:ui               # end to end in Edge (PW_CHANNEL=chromium elsewhere)
npm run perf                  # first-load budget in a throttled browser
```

`.github/workflows/ci.yml` runs all but `perf`. Against a deployment:

```bash
BASE_URL=https://your-app.onrender.com npm run test:load          # bash
$env:BASE_URL = "https://your-app.onrender.com"; npm run test:load   # PowerShell
```

`test:load` and `test:contract` **create accounts and chat messages** in whatever they point at.
Load tests and their results are in [docs/load-test.md](docs/load-test.md).

## Deploy (Render + Supabase)

1. Create a Supabase project and copy the **session mode** connection string (port 5432). The
   simulator's lock and the query time limits do not work through the transaction pooler. Download
   the database's CA certificate and set `DATABASE_CA`.
2. Push to GitHub. In Render choose **New > Blueprint**; `render.yaml` sets up the service from the
   `production` branch.
3. Enter `DATABASE_URL`, `DATABASE_CA`, `GROQ_API_KEY`, `ADMIN_EMAIL` and `ADMIN_PASSWORD`. Tables
   are created on start. Email links and share previews use Render's own address; set `APP_URL`
   only for a custom domain.
4. **Keep it awake.** Render's free plan sleeps after 15 idle minutes, and while it sleeps `demo`
   is not live. Have a free uptime monitor request `/api/health` every 5 minutes, and a second
   watch `/api/ready`, which fails when balls stop.
5. After deploying over an older version, run `npm run leaderboard:verify` once.

Worth setting (all optional, see `.env.example`): `ALERT_WEBHOOK_URL` (Discord or Slack),
`METRICS_TOKEN` (turns on `/metrics`), `SENTRY_DSN`, `BREVO_API_KEY` with `EMAIL_FROM` (email),
`VAPID_*` (keeps push subscriptions valid across databases).

On the free plan the app allows 500 open connections and 4 database connections for requests.
Backups and a tested restore: [docs/backup.md](docs/backup.md).

## API

The full description is served at `/api/openapi.json`, generated from the schemas the server
checks input against. The main endpoints:

| Method and path | Who | Notes |
|---|---|---|
| `GET /api/health` | anyone | `{"status":"ok"}` |
| `POST /api/auth/signup`, `/login` | anyone | `{token, user}`; send `Authorization: Bearer <token>` |
| `GET /api/matches` | anyone | live, upcoming, finished |
| `GET /api/matches/:id/balls?since=<seq>` | anyone | `{"balls":[…]}`; `limit` is optional |
| `WS /ws?matchId=<id>&since=<seq>` | anyone | `type: ball` with an increasing `seq` |
| `POST /api/matches/:id/predictions` | fan | `{innings, over, bucket}`; 409 once locked |
| `GET /api/matches/:id/leaderboard` | anyone | `?period=match\|week\|all` |
| `POST /api/matches/:id/chat` | fan | `{text}`; 429 past 5 per 10 s, 422 if abusive |
| `POST /api/matches/:id/ask` | anyone | `{question}` → `{answer}` |
| `POST /api/matches/:id/simulate` | admin | bowls balls now |

Errors are `{error, code}`. Overs are numbered from 1.

## How it works

```
simulator / scorer ─▶ writer ─▶ Postgres, one transaction: ball, match, predictions, totals, jobs
                        └─▶ bus (memory or Redis) ─▶ each instance's memory ─▶ WebSocket rooms
job queue (Postgres) ─▶ worker: moderation rechecks, summaries, wicket lines, email, alerts
```

- **One write path** (`server/src/sim/writer.js`). A ball is committed before anyone sees it.
- **One scorecard** (`shared/scorecard.js`): a pure reducer used by server, simulator and browser.
  Corrections are new events; the log is never edited.
- **One simulator** at a time, elected by a Postgres advisory lock. Each run of the demo has a
  secret seed, so the next ball cannot be worked out from earlier matches.
- **Locked predictions.** The writer locks the match row and a prediction takes a share lock on it,
  so an over cannot start halfway through a pick; a unique key allows one per fan per over.
- **Leaderboards** are recalculated for the affected fans inside the scoring transaction, so
  reading one is an indexed lookup.
- **Roles.** `ROLE=web` and `ROLE=worker` split serving from background work (both need Redis); the
  default, `all`, needs only Postgres.

### How does a reconnecting fan get the missed balls?

The browser remembers the last `seq` it applied and reconnects with `since=<seq>`. In one
synchronous block the server queues every later ball from memory and then adds the socket to the
room, so no live ball can slip between (`realtime/hub.js`). A page more than 120 entries behind
gets one snapshot of the match instead. Other clients always get every ball.

### How is the AI stopped from inventing stats?

- **Ask** never lets the model write an answer. Code computes every number. A question must be
  fully accounted for by one of a fixed set of queries, or it is refused; the model may only say
  what an unfamiliar word means, and the same check then applies.
- **Commentary** is written as templates with slots for names, checked against a closed list of
  words allowed for that outcome (`ai/validator.js`). An unknown player, shot, injury or crowd
  cannot appear because none of those words is on the list. When unsure, a written line is used.
- **Summaries:** code picks the three highlights; a rewording that changes a name or number is
  thrown away.

The checks bound which words can appear; they cannot judge every shade of tone.

### Moderation

Local rules (English, Hindi, Hinglish, common disguises, threats) refuse outright. The model then
has 800 ms; if it cannot answer, the message is posted, queued, checked in a batch and removed for
everyone if abusive. On the project's own held-out sets the local rules alone scored 100%
precision with 81% to 100% recall; those sets are small and were written by the same author.

### What breaks first at 100,000 fans?

Measured, one instance on one CPU holds live balls under 0.3 s up to 10,000 fans, but recovers
well from everyone reconnecting at once only to about 5,000 ([numbers](docs/load-test.md)).

1. **Socket writes.** Every ball is one write per fan; half the CPU at 5,000 is exactly that. Run
   about 20 `web` instances behind a load balancer with Redis, and one `worker`.
2. **Reconnect storms.** Handled per instance (spread-out retries, snapshots, a connection cap,
   gradual shutdown); at this size the balls endpoint also belongs behind a CDN.
3. **Fan writes.** Predictions spike before each over and every signup hashes a password (41 ms of a
   core). That wants more web instances, a connection pooler and, eventually, batched writes.
4. **Chat** grows with fans squared: shard rooms or sample messages.
5. **AI quota** runs out long before any server, which is why it is capped and optional.

## Security, in short

Two-hour access tokens backed by server sessions, a rotating `HttpOnly` refresh cookie, passwords
hashed with scrypt, roles checked against the database, a strict content security policy,
per-address and per-account rate limits, verified database TLS, and an audit log of staff actions.
Logs hold no names, emails, addresses or message text.

## Renaming it

Change `shared/brand.js`, run `npm run icons`, rebuild. The demo's stored name follows at the next
start.

## Limits and what is not tested

- Never run on Render or a hosted database from here; no real network, push delivery, email
  delivery, screen reader or real phone.
- The Hindi needs a fluent reader. Commentary, AI text and account emails are in English.
- The privacy policy and terms (`client/src/legal.js`) are drafts for a lawyer, with blanks.
- Reduced-overs matches take the target the scorer enters; there is no DLS calculation.
- Dead jobs and AI usage are API only (`/api/admin/jobs`, `/api/admin/ai`), with no screen.
