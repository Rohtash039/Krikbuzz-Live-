# Krikbuzz Live

**A Real-Time Cricket Platform**

![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?logo=nodedotjs&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![Express](https://img.shields.io/badge/Express-5-000000?logo=express&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169E1?logo=postgresql&logoColor=white)
![WebSocket](https://img.shields.io/badge/Live_updates-WebSocket-blueviolet)

**Live Demo:** <https://krikbuzz-live-4hyv.onrender.com> · **Repository:** <https://github.com/Rohtash039/Krikbuzz-Live-.git>

Krikbuzz Live is a cricket match centre that delivers every ball to every viewer as it happens,
and gives them something to do between deliveries: predict the next over, climb a leaderboard,
chat with other fans and ask questions about the match.

A demonstration T20 match (id `demo`) bowls a ball every 2 seconds and never stops, so the
platform can be explored without a real fixture. All teams and players are fictional.

## Contents

- [Overview](#overview)
- [Features](#features)
- [Technology stack](#technology-stack)
- [Architecture](#architecture)
- [Project structure](#project-structure)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [API](#api)
- [Real-time protocol](#real-time-protocol)
- [AI features](#ai-features)
- [Database](#database)
- [Testing](#testing)
- [Deployment](#deployment)
- [Security](#security)
- [Performance and scaling](#performance-and-scaling)
- [Known limitations](#known-limitations)
- [Future improvements](#future-improvements)
- [Contributing](#contributing)

## Overview

A score page that has to be refreshed is always out of date, and a live feed that loses a phone's
connection for a minute usually loses that minute of play. Krikbuzz Live is built around a
numbered log of deliveries: the server commits each ball before anyone sees it, pushes it over a
WebSocket, and replays anything a viewer missed when they reconnect.

Anyone can watch without an account. Signing in adds predictions, chat, private leagues and alert
preferences. Staff accounts can moderate chat, manage teams and fixtures, and score a match by hand
from a phone.

Beyond showing a score, the platform:

- leaves no gap: missed balls are replayed in order, or replaced by a snapshot after a long absence;
- treats a correction as a new event, so the record is never silently rewritten;
- locks predictions in the database, so a pick cannot be made after its over has started;
- answers questions only from stored match data, and refuses what the data cannot answer.

## Features

| Area | What is included |
|---|---|
| Live match | Score, batters, bowler, current over, ball-by-ball commentary, scorecard, charts, partnerships, key moments, a labelled win estimate and a shareable scorecard image |
| Predictions | Runs in the next over (`0-5`, `6-10`, `11+`): 10 points for the right range, 3 for the one beside it. Match, weekly and all-time boards (the last two count the first 50 picks of a day), accuracy, streaks, badges, private leagues. Points only, no money |
| Chat | A fresh room for each match; replies, reactions, reporting, blocking, deleting your own message |
| Moderation | Automatic filtering, a moderators' queue, message removal, mutes, short bans, slow mode |
| Ask the match | Questions about the current match in plain words; voice input where the browser supports speech recognition |
| Alerts | Web push for wickets, innings break, result and match start, by team, with quiet hours |
| Matches | Teams, players, tournaments, points tables, history, and a scorer console with corrections and undo |
| Accounts | Sign-up, sign-in, profile, password change, data export and deletion; email verification and password reset when an email provider is configured |
| Interface | Responsive from a 375 px phone upwards, English and Hindi, installable, shows the latest score when offline |

A sign-in lasts while the site is open. Refreshing, moving between pages and opening another tab
keep it. Closing the last tab, closing the browser or restoring a closed one ends it, and someone
who has signed in before is then shown the login page, with the choice to carry on without signing
in. Signing out in one tab signs out the others. First-time visitors go straight to the match.

**Optional features** need configuration: AI text (an LLM API key), account email (a Brevo key and
sender), error tracking (Sentry), alerts to a chat channel (a Discord or Slack webhook) and metrics
(a token). The platform runs without any of them.

**Partial:** the external data provider adapter is a stub that reads deliveries from a local file.
It shows where a licensed feed would plug in and makes no network calls.

## Technology stack

| Layer | Technology |
|---|---|
| Frontend | React 19, Vite 8, plain CSS, lucide-react icons, Inter font, a hand-written service worker |
| Backend | Node.js 22 or later, Express 5, ES modules |
| Real-time | `ws` 8 WebSockets; Redis 7 publish/subscribe through `ioredis` when several instances run |
| Database | PostgreSQL 17 with `pg`; versioned SQL migrations |
| Validation and API description | zod 4, OpenAPI 3.1 |
| Authentication and security | `jsonwebtoken`, Node's `scrypt`, server-side sessions |
| AI and external services | Any OpenAI-compatible API (Groq by default), Brevo email, Web Push (`web-push`) |
| Operations | JSON logs, Prometheus metrics (`prom-client`), optional Sentry (`@sentry/node`) |
| Testing and quality | Node's test runner, Playwright, axe, ESLint 10, TypeScript 7 checking JSDoc types |
| Build and deployment | Vite, Docker, Docker Compose, Render Blueprint, GitHub Actions workflow |

## Architecture

```mermaid
flowchart LR
  B["Browser<br/>React app and service worker"]

  subgraph S["Node.js server"]
    API["REST API<br/>Express"]
    HUB["WebSocket rooms"]
    MEM["In-memory match store"]
    SIM["Simulator<br/>one elected leader"]
    W["Ball writer"]
    BUS["Message bus<br/>in-process or Redis"]
    WK["Background workers"]
  end

  DB[("PostgreSQL")]
  LLM["LLM provider<br/>optional"]
  EXT["Email and web push<br/>optional"]

  B -- HTTPS --> API
  HUB -- "balls, chat, boards" --> B
  API --> MEM
  API -- "accounts, chat, predictions" --> DB
  API -- "scorer entries" --> W
  SIM --> W
  W -- "one transaction" --> DB
  W --> BUS
  API --> BUS
  BUS --> MEM
  BUS --> HUB
  DB -- "job queue" --> WK
  WK --> EXT
  WK --> LLM
  API -- "moderation, unfamiliar questions" --> LLM
```

- **One write path.** The simulator, the scorer console and the provider adapter all go through
  `server/src/sim/writer.js`. A ball, the match state, scored predictions, leaderboard totals and
  follow-up jobs are committed in one transaction, and only then published.
- **One scorecard.** `shared/scorecard.js` is a pure reducer used by the server, the simulator and
  the browser, so they cannot disagree about a score.
- **Frontend.** A single-page app with its own small router. It loads a snapshot over HTTP, then
  follows the socket from that sequence number. Secondary pages, dialogs and the Hindi strings load
  when needed.
- **Live simulation.** Exactly one instance runs the simulator, chosen by a PostgreSQL advisory
  lock. Each run of the demo has its own secret seed, so the next ball cannot be worked out from
  earlier matches, and a restart resumes where it stopped.
- **Persistence.** PostgreSQL is the only required service. Active matches are also held in memory,
  so reads and replays do not wait on the database.
- **Redis is optional.** Without it, messages and rate limits are kept inside the process, which is
  correct for one instance. With `REDIS_URL` set, instances share both. Running more than one
  instance, or splitting the roles (`ROLE=web`, `ROLE=worker`), requires it.

## Project structure

```text
.
├── client/                 React application
│   ├── public/             Service worker and static files
│   └── src/
│       ├── components/     Match, chat, prediction and account UI
│       ├── pages/          One component per route
│       ├── i18n/           English and Hindi strings
│       └── lib/            Router, hooks, offline and title helpers
├── server/src/
│   ├── routes/             HTTP endpoints, grouped by area
│   ├── realtime/           WebSocket rooms, slow-client policy, message bus
│   ├── sim/                Simulator, leader election, ball writer
│   ├── sources/            Simulator, manual and provider ball sources
│   ├── core/               Predictions, boards, chat, jobs, sessions and more
│   ├── ai/                 Commentary, summaries, moderation, Ask
│   ├── db/                 Connection pools and migrations
│   ├── schemas.js          Request schemas, shared with the API description
│   └── index.js            Entry point
├── shared/                 Scoring rules and brand, used by server and browser
├── scripts/                Maintenance and measurement tools
├── tests/                  unit, integration, contract, load, ui and eval
├── types/                  Shared type declarations
├── docs/                   Load test results, backup guide, verification notes
├── .github/workflows/      Continuous integration
├── Dockerfile
├── docker-compose.yml      PostgreSQL and Redis; a two-instance profile
├── render.yaml             Render Blueprint
└── .env.example            Every setting, with comments
```

## Getting started

### Prerequisites

- **Node.js 22 or later** (CI and the Docker image use 24)
- **Git**
- **PostgreSQL 17**, either through Docker or installed directly
- **Redis 7**: only for more than one instance, and for some tests

### 1. Clone and install

```bash
git clone https://github.com/Rohtash039/Krikbuzz-Live-.git krikbuzz-live
cd krikbuzz-live
npm ci
```

### 2. Start a database

**With Docker** (Windows, macOS, Linux):

```bash
docker compose up -d postgres
```

This serves PostgreSQL on port 5433, which the example settings already point to. Add `redis` to
the command to start Redis on port 6380.

**Without Docker:** install PostgreSQL 17, create an empty database, and put its address in
`DATABASE_URL` in the next step.

```bash
createdb -U postgres krik
# DATABASE_URL=postgres://postgres:<password>@localhost:5432/krik
```

On Windows, `createdb.exe` is in `C:\Program Files\PostgreSQL\17\bin`.

### 3. Configure

```bash
cp .env.example .env            # macOS, Linux
```

```powershell
Copy-Item .env.example .env     # Windows PowerShell
```

Set `ADMIN_EMAIL` and `ADMIN_PASSWORD`, and replace `JWT_SECRET` with a long random string. Add
`GROQ_API_KEY` to turn on the AI text.

### 4. Build and run

```bash
npm run build
npm start
```

Open <http://localhost:3000>. Migrations run automatically at start-up, and the admin account is
created on the first start.

### Development mode

Run the server with automatic restarts, and the Vite dev server with hot reload, in two terminals:

```bash
npm run dev          # API and WebSocket on port 3000
npm run dev:client   # interface on Vite's port, proxying to 3000
```

### Running in Docker

Two app instances behind nginx, sharing PostgreSQL and Redis, on <http://localhost:8088>:

```bash
docker compose --profile scale up --build
```

`Dockerfile` also builds a standalone image for a single instance.

## Configuration

Settings are environment variables. `npm start` reads `.env` if it exists; variables already set in
the shell take precedence. Never commit `.env`. [`.env.example`](.env.example) documents every one.

### Core

| Variable | Purpose | Required |
|---|---|---|
| `DATABASE_URL` | PostgreSQL connection string | In deployment. Defaults to the Compose database |
| `JWT_SECRET` | Signs access tokens | In production. Otherwise a random one is made at each start, so tokens stop working on restart |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Creates the admin account on first start | No. Without them there is no admin |
| `PORT` | HTTP port (3000) | No |
| `NODE_ENV` | `production` turns on secure cookies and HSTS | In deployment |
| `APP_URL` | Public address used in email links and link previews | No. Render's own address is used there |
| `CLIENT_IP_HEADER` | Header carrying the visitor's address behind a proxy | Behind a proxy |
| `DATABASE_CA` | Certificate authority of a hosted database (path or PEM) | For hosted databases with their own CA |
| `DATABASE_TLS_INSECURE` | Encrypts without verifying the server. Last resort | No |
| `REDIS_URL` | Shares messages and rate limits between instances | For several instances or split roles |
| `ROLE` | `all` (default), `web` or `worker` | No |

### AI

| Variable | Purpose | Required |
|---|---|---|
| `GROQ_API_KEY` | Enables AI features through Groq | No. Templates and local rules are used without it |
| `LLM_API_KEY`, `LLM_BASE_URL` | Another OpenAI-compatible provider | No |
| `LLM_MODEL_COMMENTARY`, `LLM_MODEL_ASK`, `LLM_MODEL_MODERATION` | Model per task | No |
| `LLM_FALLBACK_API_KEY`, `LLM_FALLBACK_MODEL`, `LLM_FALLBACK_BASE_URL` | Second provider | No |
| `LLM_RPM` | Requests per minute per model (10) | No |
| `LLM_TEMPLATE_DAILY_CAP`, `LLM_WICKET_DAILY_CAP`, `LLM_SUMMARY_DAILY_CAP`, `LLM_ASK_DAILY_CAP`, `LLM_MODERATION_DAILY_CAP` | Daily call limits | No |
| `COMMENTARY_WARMUP` | Writes missing commentary templates at start | No |

### Email, push and monitoring

| Variable | Purpose | Required |
|---|---|---|
| `BREVO_API_KEY`, `EMAIL_FROM` | Sends verification and reset email | No. In development links are logged; in production both features are off |
| `EMAIL_DAILY_CAP`, `EMAIL_RESET_RESERVE`, `BREVO_API_URL` | Email limits and endpoint | No |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Web push identity | No. Generated and stored in the database if unset |
| `PUSH_WORKER` | `false` stops this instance sending notifications | No |
| `METRICS_TOKEN` | Turns on `/metrics` | No |
| `ALERT_WEBHOOK_URL` | Discord or Slack alert when balls stop | No. Alerts are logged |
| `ALERT_AFTER_MS`, `ALERT_GRACE_MS` | When that alert fires | No |
| `SENTRY_DSN` | Error tracking | No |
| `LOG_LEVEL` | `info` by default | No |

### Tuning

All optional, with working defaults.

| Variable | Purpose |
|---|---|
| `TICK_MS`, `SIM_ENABLED` | Time between simulated balls (2000, at most 2900), or no simulation |
| `ACCESS_TOKEN_TTL`, `REFRESH_TOKEN_DAYS` | Access token life (2h) and how long an unused session is kept (30 days) |
| `PG_POOL_MAX`, `PG_STATEMENT_TIMEOUT_MS`, `PG_WRITE_TIMEOUT_MS` | Database pool size and time limits |
| `WS_MAX_CONNECTIONS`, `WS_SHED_BYTES`, `WS_SLOW_BYTES`, `WS_SLOW_MS`, `WS_HARD_BYTES` | Socket cap and slow-client thresholds |
| `WS_SNAPSHOT_BEHIND`, `WS_CHAT_BATCH_MS`, `WS_DRAIN_MS` | Snapshot threshold, chat batching, shutdown pace |
| `LIMIT_LOGIN_PER_USER`, `LIMIT_LOGIN_PER_IP`, `LIMIT_SIGNUP_PER_IP`, `LIMIT_MAIL_PER_USER`, `LIMIT_MAIL_PER_IP` | Account rate limits |
| `LIMIT_ASK_PER_IP`, `LIMIT_PUSH_PER_IP`, `LIMIT_LEAGUE_JOIN_PER_USER`, `LIMIT_WS_OPEN_PER_IP`, `LIMIT_WS_NEW_PER_IP` | Other rate limits |
| `HASH_CONCURRENCY`, `HASH_QUEUE` | Password hashing concurrency and queue |
| `READ_CACHE_MS` | How long identical public reads are shared |
| `DEMO_BALL_RETENTION_HOURS` | How long the demo's raw balls are kept. Scorecards are kept permanently |

## API

The complete description is served at `/api/openapi.json`, generated from the same schemas the
server validates requests with. Authenticated requests send `Authorization: Bearer <token>`.

### Main endpoints

| Method | Endpoint | Purpose | Access |
|---|---|---|---|
| GET | `/api/health` | The process is up | Anyone |
| GET | `/api/ready` | Database answers and the demo is bowling; 503 otherwise | Anyone |
| POST | `/api/auth/signup` | Create an account | Anyone |
| POST | `/api/auth/login` | Sign in | Anyone |
| POST | `/api/auth/refresh` | New access token from the session cookie | Cookie |
| POST | `/api/auth/logout` | End this session | Anyone |
| GET | `/api/matches` | Live, upcoming and finished matches | Anyone |
| GET | `/api/matches/{id}` | One match | Anyone |
| GET | `/api/matches/{id}/balls?since=<seq>` | Every ball after `seq`; optional `limit` | Anyone |
| GET | `/api/matches/{id}/scorecard` | The match as it stands | Anyone |
| GET | `/api/matches/{id}/leaderboard?period=match\|week\|all` | Prediction leaderboard | Anyone |
| POST | `/api/matches/{id}/predictions` | Predict an over's runs | Signed in |
| GET | `/api/matches/{id}/chat` | Chat history | Anyone |
| POST | `/api/matches/{id}/chat` | Post a message | Signed in |
| POST | `/api/matches/{id}/ask` | Ask about the match | Anyone |
| POST | `/api/matches/{id}/simulate` | Bowl balls immediately | Admin |
| POST | `/api/matches/{id}/events` | Enter a ball or event by hand | Admin |
| POST | `/api/matches/{id}/corrections` | Correct or undo an entry | Admin |

Further groups: account and data (`/api/me`), private leagues (`/api/leagues`), teams, players and
tournaments (`/api/teams`, `/api/players/{playerId}`, `/api/tournaments`), moderation
(`/api/moderation`) and administration (`/api/admin`). With `METRICS_TOKEN` set, `GET /metrics`
serves Prometheus metrics to requests that carry it.

### Examples

```http
POST /api/auth/signup
Content-Type: application/json

{ "email": "fan@example.com", "password": "secret123", "name": "Asha" }
```

```json
{
  "token": "<access token>",
  "user": { "id": 2, "email": "fan@example.com", "name": "Asha", "role": "fan", "emailVerified": false }
}
```

```http
POST /api/matches/demo/ask
Content-Type: application/json

{ "question": "what is the score?" }
```

```json
{ "answer": "Mumbai Monsoon (1st innings): 6/0 in 0.4 overs.", "intent": "score", "answered": true }
```

Errors carry a message and a stable code:

```json
{ "error": "Wrong email or password", "code": "loginWrong", "vars": {} }
```

A prediction takes `{ "innings": 1, "over": 5, "bucket": "6-10" }`; overs are numbered from 1.
Chat takes `{ "text": "..." }` and allows 5 messages in 10 seconds (429 beyond that, 422 for a
message judged abusive).

## Real-time protocol

```text
ws(s)://<host>/ws?matchId=<id>&since=<seq>
```

Watching needs no account. The server only sends; it does not read messages from clients.

**Sequence numbers.** Every delivery, correction and scorer entry in a match takes the next
integer `seq`. The numbering continues from one demo match to the next.

**Catch-up.** With `since`, the server sends every later entry in order, then a `ready` message,
then live updates. Queuing the backlog and joining the room happen in one synchronous step, so no
live ball can fall between them. Without `since`, only new entries are sent.

**Opt-in compaction.** A client that adds `v=2` receives one `snapshot` instead of the backlog when
it is more than 120 entries behind, and receives bursts of chat as `chat_batch`. Other clients
always receive every ball.

| Message type | Sent when |
|---|---|
| `ball`, `correction`, scorer events | The match changes; all carry `seq` |
| `ready` | The backlog has been sent; carries `lastSeq` |
| `snapshot` | A `v=2` client is far behind |
| `commentary` | A better line replaces a ball's commentary |
| `chat`, `chat_batch`, `chat_reaction`, `chat_removed`, `chat_settings` | Chat changes |
| `leaderboard`, `summary` | An over is scored; an innings summary is ready |

**Heartbeat.** The server pings every 25 seconds and closes a socket that did not answer the
previous ping.

**Reconnection.** The browser reconnects with its last `seq`, after a randomised delay whose upper
limit grows from 1 to 15 seconds, so a whole audience does not return at once.

**Limits.** A client that reads too slowly first stops receiving chat and leaderboard updates, then
is disconnected; balls are never skipped. A refused upgrade returns 404 (unknown match), 429 (too
many from one address) or 503 (server full or restarting). On shutdown, sockets are closed
gradually with code 1012.

Sockets are served for active matches. A finished match is read over HTTP.

## AI features

The LLM is optional and is never the source of a number.

| Feature | How it works | Without an API key |
|---|---|---|
| Commentary | The model writes templates for each kind of delivery once; code fills in the names. A live line is written only for a wicket while someone is watching | Built-in lines |
| Innings summaries | Code picks three highlights; the model may reword them | The highlights as generated |
| Ask the match | Code computes and words every answer. The model only explains unfamiliar words | Works for wording the parser knows |
| Chat moderation | Local rules first, then a model check | Local rules only |

**Keeping answers grounded.** A question must be fully accounted for by one of a fixed set of
queries (`server/src/ai/ask`), or it is refused. The model may say what an unfamiliar word means,
and the same check is applied again. Commentary templates may only use words from a closed list
for their outcome (`server/src/ai/validator.js`), so an unknown player, shot or injury cannot
appear. A reworded summary that changes a name or a number is discarded. These checks limit which
words can appear; they cannot judge every shade of tone.

**Moderation.** Local rules for English, Hindi, Hinglish, common disguises and threats refuse a
message outright. The model then has 800 ms. If it cannot answer in time, the message is posted,
queued, checked again in a batch and removed for everyone if abusive.

**Every ball records its origin** as `ai_live`, `ai_template` or `builtin` in `commentarySource`.

**Provider and cost control.** Groq is the default, and any OpenAI-compatible API can be used, with
an optional second provider. Calls are limited per minute and per day, and a circuit breaker pauses
a provider that keeps failing. Chat messages and unfamiliar questions are sent to the configured
provider.

The win estimate is a calculation in `shared/winprob.js`, not a model.

## Database

Migrations in `server/src/db/migrations` run in name order, once each, inside one transaction.
Files that have run are never edited; a change is a new file.

| Tables | Purpose |
|---|---|
| `users`, `sessions`, `refresh_tokens`, `email_tokens` | Accounts and sign-ins |
| `matches`, `balls`, `summaries` | Matches, the ball log, innings summaries |
| `teams`, `players`, `tournaments`, `match_players`, `player_match_stats` | Catalogue, squads and figures |
| `predictions`, `board_totals`, `board_days`, `leagues`, `league_members` | Picks, leaderboards, private leagues |
| `chat`, `chat_reactions`, `chat_reports`, `user_blocks` | Chat and moderation |
| `push_subscriptions` | Alert subscriptions and preferences |
| `jobs`, `llm_usage`, `commentary_templates` | Background queue, AI budgets, stored templates |
| `audit_log`, `settings`, `schema_migrations` | Staff actions, stored keys, migration record |
| `commentary` | Unused; left from an earlier version |

The main relationships:

```mermaid
erDiagram
  users ||--o{ sessions : has
  sessions ||--o{ refresh_tokens : issues
  users ||--o{ predictions : makes
  matches ||--o{ predictions : receives
  matches ||--o{ balls : records
  matches ||--o{ summaries : has
  matches ||--o{ chat : hosts
  users ||--o{ chat : writes
  chat ||--o{ chat_reactions : gets
  chat ||--o{ chat_reports : gets
  users ||--o{ leagues : owns
  leagues ||--o{ league_members : includes
  users ||--o{ league_members : joins
  tournaments |o--o{ matches : groups
  teams |o--o{ matches : plays
  teams |o--o{ players : has
  matches ||--o{ match_players : fields
  players |o--o{ match_players : "appears as"
```

Backup and restore are covered in [docs/backup.md](docs/backup.md).

## Testing

| Suite | What it covers | Command | Needs |
|---|---|---|---|
| Lint and types | Code and JSDoc types | `npm run lint`, `npm run typecheck` | Nothing |
| Unit | Scoring rules, AI checks, statistics | `npm test` | Nothing |
| Integration | The server against real services | `npm run test:integration` | PostgreSQL, Redis; Docker for the TLS and outage tests |
| Contract | The public API, black box | `npm run test:contract` | A running server |
| Load | 50 clients receiving every ball while others sign up | `npm run test:load` | A running server |
| Scale | Two instances delivering the same balls and chat | `npm run test:scale` | The `scale` Compose profile |
| Regression | Contract, load and two instances in one run | `npm run test:regression` | PostgreSQL, Redis |
| End to end | Browser flows and automated accessibility checks | `npm run test:ui` | PostgreSQL, Microsoft Edge |
| Performance | First-load budget on a throttled browser | `npm run perf` | PostgreSQL, Microsoft Edge |

Start the services with `docker compose up -d postgres redis`. Tests create and drop their own
databases, whose names end in `_test`.

To use Chromium in place of Edge, install it with `npx playwright install chromium` and set
`PW_CHANNEL=chromium`.

To test a deployed server:

```bash
BASE_URL=https://krikbuzz-live-4hyv.onrender.com npm run test:load                 # macOS, Linux
$env:BASE_URL = "https://krikbuzz-live-4hyv.onrender.com"; npm run test:load       # PowerShell
```

> **Note:** `test:contract` and `test:load` create accounts and chat messages on the server they
> point at.

`tests/eval` holds question and message sets for measuring Ask and moderation. Load measurements
are in [docs/load-test.md](docs/load-test.md), and what each area has been checked with is in
[docs/final-report.md](docs/final-report.md). The workflow in `.github/workflows/ci.yml` runs lint,
types, unit, build, dependency audit, integration, regression and browser tests.

## Deployment

The repository includes a Render Blueprint. These steps describe the configuration; the project
has not yet been deployed to Render or tested against a hosted database.

### 1. Push to GitHub

```bash
git remote add origin https://github.com/Rohtash039/Krikbuzz-Live-.git
git push -u origin production
```

`render.yaml` deploys the `production` branch.

### 2. Create the database

Any PostgreSQL will do. With Supabase, use the **session mode** connection string (port 5432): the
simulator's lock and the query time limits do not work through the transaction pooler. Download the
CA certificate from the database settings for `DATABASE_CA`.

### 3. Create the service

In Render, choose **New → Blueprint** and select the repository. The Blueprint sets:

| Setting | Value |
|---|---|
| Runtime | Node 24, free plan, Singapore |
| Build command | `npm ci --include=dev && npm run build` |
| Start command | `node server/src/index.js` |
| Health check | `/api/health` |
| Preset variables | `NODE_ENV`, `CLIENT_IP_HEADER`, `WS_MAX_CONNECTIONS=500`, `PG_POOL_MAX=4`, a generated `JWT_SECRET` |

Enter `DATABASE_URL`, `DATABASE_CA`, `ADMIN_EMAIL` and `ADMIN_PASSWORD`. `GROQ_API_KEY`,
`BREVO_API_KEY`, `EMAIL_FROM`, `LLM_FALLBACK_API_KEY` and `LLM_FALLBACK_MODEL` are optional.
Tables are created on first start.

### 4. After deploying

- Check `/api/health` and `/api/ready`.
- After deploying over an older version, run `npm run leaderboard:verify` once.

### Operating notes

- **One instance** is what the Blueprint configures. More than one needs `REDIS_URL`.
- **WebSockets** use the same address and port as the site, over `wss` behind HTTPS. A deploy
  closes sockets over a few seconds and browsers reconnect with their last `seq`.
- **The free plan sleeps when idle,** and the demo does not run while it sleeps. An external uptime
  monitor on `/api/health` reduces this, and one on `/api/ready` reports when balls stop. Neither
  guarantees availability.
- **Capacity on the free plan** is limited to 500 open sockets and about two sign-ups a second.

## Security

- Passwords are hashed with `scrypt` and a per-user salt.
- Short-lived JWT access tokens are tied to server-side sessions, checked on each request, so
  logout, bans and role changes reach every instance within 30 seconds at most.
- The refresh token is an `HttpOnly`, `SameSite=Strict` session cookie, rotated on use. Reusing an
  old one ends the session. Only hashes of refresh and email tokens are stored.
- Cookie-authenticated requests must come from the same origin.
- Roles (`fan`, `moderator`, `admin`) are read from the database, never from the request.
- Request bodies are validated with schemas and limited to 10 KB.
- Rate limits apply per account and per address.
- A strict Content Security Policy and related headers; HSTS in production.
- Database certificates are verified for hosted databases.
- SQL uses bound parameters for user input.
- Staff actions are written to an audit log.
- Logs omit names, email addresses, IP addresses and message text, and error reports are scrubbed.

## Performance and scaling

Measured with one server instance held to one CPU: live balls stayed under 0.3 s up to 10,000
connected viewers, and recovery from every socket dropping at once was acceptable up to about
5,000. Conditions and full results are in [docs/load-test.md](docs/load-test.md).

At much larger audiences, these give way first:

1. **Socket writes.** Each ball is one write per viewer. Scaling out means more `web` instances
   behind a load balancer, sharing Redis, with a `worker` for background jobs.
2. **Reconnect storms.** Jittered retries, snapshots, a connection cap and gradual shutdown help;
   at scale the balls endpoint also belongs behind a CDN.
3. **Writes from viewers.** Predictions spike before each over and each sign-up hashes a password.
   This calls for more instances, a connection pooler and batched writes.
4. **Chat** grows with the square of the audience, and would need rooms split or sampled.
5. **AI quota** runs out long before the servers do, which is why it is capped and optional.

## Known limitations

- Not yet tested against a hosted database, a real network, a real phone or a screen reader. Real email
  and push delivery are untested.
- The GitHub Actions workflow has not yet run on GitHub.
- The Hindi interface needs review by a fluent reader. Commentary, AI text and account email are
  in English.
- The privacy policy and terms (`client/src/legal.js`) are drafts with blanks, not legal advice.
- Reduced-over matches use the target the scorer enters; there is no DLS calculation.
- Background jobs that have been given up on, and AI usage, are available through the API only.
- Moderation accuracy has been measured on small message sets written by the project's author.
- Leaving for another site in the only open tab and pressing Back also ends the sign-in. Restored
  tabs have been tested in Edge and Chrome only. Over plain HTTP on a network address, a second tab
  asks you to sign in again.
- A session ended from another device is noticed at the next action or reload, not instantly.

## Future improvements

- A real adapter for a licensed data provider.
- DLS targets for shortened matches.
- Batched prediction writes, a CDN for ball history, and sharded chat.
- Admin screens for background jobs and AI usage.
- Translated commentary and email, and a reviewed Hindi interface.
- Real-device and screen-reader testing.

## Contributing

1. Create a branch for your change.
2. Before opening a pull request, run `npm run lint`, `npm run typecheck` and `npm test`, and the
   integration or browser tests for the area you changed.
3. Add a test with a bug fix, one that fails without it.
4. Add database changes as a new migration file; never edit one that has run.
5. Describe new endpoints in `server/src/openapi.js` (a test fails otherwise) and new settings in
   `.env.example`.
6. Keep secrets and `.env` out of commits.

To rename the product, edit `shared/brand.js`, run `npm run icons` and rebuild.

