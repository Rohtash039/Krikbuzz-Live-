# Krikbuzz Live — Architecture

How Krikbuzz Live meets its requirements: the system design, the data model and the trade-offs.

- **Live deployment:** <https://krikbuzz-live-4hyv.onrender.com>
- **Repository:** <https://github.com/Rohtash039/Krikbuzz-Live-.git>

## Contents

1. [Requirements coverage](#1-requirements-coverage)
2. [System architecture](#2-system-architecture)
3. [Live ball delivery](#3-live-ball-delivery)
4. [Predictions and leaderboard](#4-predictions-and-leaderboard)
5. [Fan chat and moderation](#5-fan-chat-and-moderation)
6. [AI layer](#6-ai-layer)
7. [Authentication and security](#7-authentication-and-security)
8. [Data model](#8-data-model)
9. [Code layout](#9-code-layout)
10. [Trade-offs](#10-trade-offs)
11. [Scaling: what breaks first at 100,000 fans](#11-scaling-what-breaks-first-at-100000-fans)
12. [Testing](#12-testing)
13. [Known limitations](#13-known-limitations)

---

## 1. Requirements coverage

Test paths are under `tests/`. "Built" means implemented and covered by the named test.

### Mandatory

| ID | Requirement | How it is met | Code | Tests | State |
|---|---|---|---|---|---|
| M1 | Sign up and log in; `fan` and `admin` roles enforced on the server | Server-side sessions behind short-lived tokens; the role is looked up on the server (cached for up to 25 s), never taken from the client | `server/src/auth.js`, `server/src/staff.js` | `integration/sessions.test.js`, `integration/roles.test.js` | Built |
| M2 | Every delivery stored with a sequence number; runs, wickets, overs (legal balls only), run rate | Append-only `balls` log keyed by `(match_id, seq)`; one pure reducer computes the scorecard for server and browser | `server/src/sim/writer.js`, `shared/scorecard.js` | `unit/scorecard.test.js`, `unit/cricket.test.js` | Built |
| M3 | Fan-out within 1 s; reconnect gets every missed ball in order, then live ones | WebSocket rooms; `?since=<seq>` queues the backlog and joins the room in one synchronous step | `server/src/realtime/hub.js`, `client/src/useMatch.js` | `integration/sockets.test.js`, `load/fifty-clients.js` | Built. The 1 s figure is measured locally, not on the live link |
| M4 | Predict the next over's bucket; lock at over start; one per fan per over; 10 / 3 points; live leaderboard | Row locks plus a unique key; scored in the same transaction as the over's last ball | `server/src/core/predictions.js` | `integration/social.test.js`, `integration/leaderboard.test.js` | Built ([scoring note](#4-predictions-and-leaderboard)) |
| M5 | Realtime chat; 5 messages per 10 s; AI moderation blocks abuse with 422 | Sliding-window limit, local rules, then a model check | `server/src/core/chat.js`, `server/src/ai/moderation.js` | `integration/chat.test.js`, `integration/moderation.test.js` | Built |
| M6a | One line of AI commentary for every ball, from ball data only, never blocking the feed | The model writes templates per outcome in advance; code fills in the names during the ball write; a live line replaces it for wickets | `server/src/ai/commentary.js`, `server/src/ai/validator.js` | `unit/commentary.test.js`, `integration/commentary.test.js` | Built. A ball gets a hand-written line when no checked AI template is free |
| M6b | "Ask the match" from stored data; no invented numbers; refuses the unanswerable | Code computes and words every answer | `server/src/ai/ask/` | `unit/ask.test.js`, `integration/ask-llm.test.js` | Built |
| M7 | Responsive mobile UI; loading, empty and error states; keyboard and screen-reader basics | Layout from 375 px up; explicit states; labelled controls | `client/src/` | `ui/layout.spec.js`, `ui/accessibility.spec.js` | Built. Not tried with a real screen reader |

### Good to have and bonus

| Item | How it is met | Code | Tests | State |
|---|---|---|---|---|
| G1: two instances with Redis pub/sub | Balls, chat, boards and sign-outs are published to Redis | `server/src/realtime/bus.js` | `load/two-instances.js` | Built; the live deployment runs one instance |
| G2: innings summary with 3 highlights | Code picks the highlights; the model may only reword them | `server/src/ai/summary.js` | `integration/summaries.test.js` | Built |
| Push notifications for wickets | Web Push (VAPID) through the job queue | `server/src/core/notify.js`, `server/src/push.js` | `integration/notify.test.js`, `ui/alerts.spec.js` | Built; delivery by a real push service is untested |
| Offline scorecard (PWA) | Service worker caches the app; the last scorecard is kept in the browser | `client/public/sw.js`, `client/src/useMatch.js` | `ui/pwa.spec.js` | Built |
| Voice "Ask the match" | Browser speech recognition; spoken questions get spoken answers | `client/src/components/Ask.jsx` | — | Built where the browser supports it; no automated test |

### Public contract

| Contract | Notes |
|---|---|
| `GET /api/health` → `{ "status": "ok" }` | No authentication |
| `POST /api/auth/signup`, `POST /api/auth/login` → `{ "token", "user" }` | `Authorization: Bearer <token>` afterwards |
| `GET /api/matches` | Live, scheduled and finished matches |
| `GET /api/matches/:id/balls?since=<seq>` → `{ "balls": [...] }` | Balls after `seq` ([retention limit](#13-known-limitations)) |
| `WS /ws?matchId=<id>&since=<seq>` | Each ball is `{ "type": "ball", "seq": n, ... }` |
| `POST /api/matches/:id/predictions` `{ innings, over, bucket }` | Bucket `0-5`, `6-10` or `11+` |
| `GET /api/matches/:id/leaderboard` | `?period=match\|week\|all` |
| `POST /api/matches/:id/chat` `{ text }` | 429 when too fast, 422 when abusive |
| `POST /api/matches/:id/ask` `{ question }` → `{ "answer" }` | Also returns `intent` and `answered` |
| `POST /api/matches/:id/simulate` | Admin only |

The full API is described at `/api/openapi.json`. The contract is tested in
`tests/contract/api.test.js`. While the service is awake, the match `demo` bowls every 2 s (the
configured interval is capped at 2.9 s) and starts a new match when one ends.

---

## 2. System architecture

One Node.js application (Express 5 and `ws`) serves the built React app, the REST API and the
WebSocket endpoint from one origin. PostgreSQL is the only required service.

```mermaid
flowchart TB
  SPA["Browser / PWA<br/>React 19 app"]

  subgraph App["Node.js server"]
    API["REST API"]
    HUB["WebSocket hub"]
    SIM["Simulator<br/>elected leader"]
    WRITER["Ball writer"]
    BUS["Message bus"]
    STORE["Match store<br/>in memory"]
    JOBS["Job workers"]
  end

  PG[("PostgreSQL 17")]
  REDIS[("Redis<br/>optional")]
  LLM["LLM provider<br/>optional"]
  GOOGLE["Google OAuth<br/>optional"]
  EXT["Email and push<br/>optional"]

  SPA -- "HTTPS" --> API
  SPA -- "WSS" --> HUB
  SIM --> WRITER
  API -- "scorer" --> WRITER
  WRITER -- "commit" --> PG
  WRITER -- "publish" --> BUS
  API -- "chat" --> BUS
  JOBS -- "results" --> BUS
  BUS --> STORE
  STORE --> HUB
  BUS --> HUB
  BUS <--> REDIS
  API --> PG
  API --> STORE
  API --> LLM
  API --> GOOGLE
  PG -- "jobs" --> JOBS
  JOBS --> LLM
  JOBS --> EXT
```

The ball writer is the only write path for balls. The bus is in-process, or Redis when configured.
Error tracking (Sentry) and an alert webhook are also optional.

| `ROLE` | Runs | Needs |
|---|---|---|
| `all` (default, used by the live deployment) | HTTP, WebSockets, simulator, jobs | PostgreSQL |
| `web` | HTTP, static files, WebSockets | PostgreSQL, Redis |
| `worker` | Simulator and job workers | PostgreSQL, Redis |

Every instance keeps its own copy of active matches in memory. It is fed by the bus and, as a
backstop, by reading new rows from PostgreSQL once a second.

---

## 3. Live ball delivery

### Write path

A ball is **committed before anyone can see it**, so a client is never shown a ball that the
database does not have.

```mermaid
sequenceDiagram
  autonumber
  participant S as Source
  participant W as Ball writer
  participant DB as PostgreSQL
  participant H as WebSocket hub
  participant C as Client

  S->>W: simulator or scorer event
  W->>DB: BEGIN, lock match row
  W->>W: next seq, commentary line
  W->>DB: insert ball, update state
  W->>DB: queue notifications
  W->>DB: score a finished over
  W->>DB: COMMIT
  W->>H: publish through the bus
  H->>H: update match store
  H-->>C: ball over /ws
```

The writer serialises writes per match. If another instance has written since it last looked, it
catches up and retries. Each demo match has its own random secret, and each ball is derived from it,
so public history does not reveal the next ball.

### Reconnecting without missing a ball

The client remembers the last `seq` it saw and reconnects with `since=<seq>`.

```mermaid
flowchart TD
  A["Connect /ws?matchId=demo&since=N"] --> B{"Client sent v=2 and<br/>more than 120 entries behind?"}
  B -- "no" --> C["Queue every entry after N, in order"]
  B -- "yes" --> D["Queue one snapshot of the<br/>match as it stands"]
  C --> E["Join the match room<br/>(same synchronous step)"]
  D --> E
  E --> F["Send ready with lastSeq"]
  F --> G["Live balls follow"]
```

- **A plain client** (`?since=` alone, as the contract describes) receives every entry one by one.
- **The web app** adds `v=2`, so after a long absence it takes a snapshot instead of replaying.
- Queuing and joining happen with no `await` between them, so no live ball can slip into the gap.
- The browser ignores any `seq` it already has, and reconnects after a random delay that grows from
  1 s to 15 s so that a whole audience does not return at once.

### Messages and slow clients

| Type | Meaning |
|---|---|
| `ball`, `correction`, scorer events | The match changed; each carries `seq` |
| `ready`, `snapshot` | Catch-up finished, or replaced the backlog |
| `commentary` | A better line for an earlier ball |
| `chat`, `chat_batch`, `chat_reaction`, `chat_removed`, `chat_settings` | Chat changes |
| `leaderboard`, `summary` | An over was scored; an innings summary is ready |

| Data queued for one socket | Action (defaults in `server/src/config.js`) |
|---|---|
| Over 256 KB | Skip chat reactions, chat lines and leaderboard updates; never balls |
| Over 1 MB for 15 s | Disconnect; the client reconnects and catches up |
| Over 8 MB | Disconnect at once |

Bursts of chat are batched every 250 ms for `v=2` clients. On shutdown, sockets are closed
gradually (code 1012).

---

## 4. Predictions and leaderboard

```mermaid
sequenceDiagram
  autonumber
  participant F as Fan
  participant API as API
  participant DB as PostgreSQL
  participant W as Ball writer

  F->>API: POST predictions (innings, over, bucket)
  API->>DB: lock match row FOR SHARE
  alt the over has started
    API-->>F: 409 locked
  else still open
    API->>DB: insert, unique on fan, match, run, innings, over
    alt already predicted
      API-->>F: 409 already predicted
    else stored
      API-->>F: 201 pending
    end
  end
  W->>DB: lock match row FOR UPDATE
  W->>DB: on the over's last ball, set points and totals
  W->>DB: COMMIT
  W-->>F: leaderboard update over /ws
```

- **Locking is done by the database.** The writer needs an exclusive lock on the match row and a
  prediction holds a shared one, so a pick is either stored before the over's first ball or refused.
- **One pick per over** is a unique constraint, so two simultaneous requests cannot both succeed.
- **Scoring:** 10 points for the right range, 3 for a neighbouring range **on either side**
  (the requirement says "the next one"; this reads it as adjacent).
- **Corrections** rescore the affected picks.
- **Leaderboards** are read from stored totals (`board_days`, `board_totals`) that are recalculated
  from the picks, never incremented. The weekly and all-time boards count each fan's first 50 scored
  picks of a day, using India's calendar. Private leagues rank their own members.

---

## 5. Fan chat and moderation

```mermaid
flowchart TD
  A["POST /chat"] --> B{"Under 5 messages<br/>in 10 s?"}
  B -- "no" --> R1["429"]
  B -- "yes" --> C{"Muted, or slow mode<br/>wait left?"}
  C -- "yes" --> R2["403 or 429"]
  C -- "no" --> D{"Local rules:<br/>abusive?"}
  D -- "yes" --> R3["422"]
  D -- "no" --> E{"Model verdict<br/>within 800 ms"}
  E -- "abusive" --> R3
  E -- "clean" --> F["Store and broadcast"]
  E -- "no answer" --> G["Store, broadcast and<br/>queue a recheck"]
  G --> H{"Batch recheck:<br/>abusive?"}
  H -- "yes" --> I["Hide and send chat_removed"]
```

- Local rules cover English, Hindi and Hinglish, common disguises and threats. Without an API key
  they are the only check.
- The rate limit is applied before moderation, and is shared through Redis when configured.
- Each demo match has a fresh room. Removed messages are hidden, not deleted.
- Fans can reply, react, report and block. Moderators can remove, mute, ban and set slow mode.

---

## 6. AI layer

The model is optional and is **never the source of a number**. The live feed never waits for it.

### Commentary for every ball

```mermaid
flowchart TB
  subgraph Ahead["In advance, by the leader"]
    T1["Model writes templates<br/>per ball outcome"] --> T2["Word-list rules,<br/>then proofreading"] --> T3[("commentary_templates")]
  end
  subgraph Live["During the ball write, no network call"]
    B1["Ball outcome"] --> B2["Pick a template not used<br/>in recent balls,<br/>else a built-in line"] --> B3["Code fills in names"]
  end
  T3 --> B2
  B3 --> W{"Wicket with<br/>viewers connected?"}
  W -- "yes" --> J["Job: model writes one line,<br/>checked, sent as commentary"]
```

Each ball records where its line came from in `commentarySource`: `ai_template`, `ai_live` or
`builtin`. Templates may use only words from a closed list for their outcome, so they cannot name
an outsider or describe a shot or injury that the data does not contain.

### Ask the match

```mermaid
flowchart TD
  Q["Question"] --> P["Parser reads names,<br/>numbers and concepts"]
  P --> U{"Anything it cannot<br/>answer, such as a forecast?"}
  U -- "yes" --> REF["Refuse"]
  U -- "no" --> K{"Any unfamiliar words?"}
  K -- "no" --> M{"One query accounts for<br/>every word?"}
  K -- "yes" --> L["Model says which known<br/>concept each word means"]
  L --> M
  M -- "no" --> REF
  M -- "yes" --> C["Code computes and words<br/>the answer from stored balls"]
```

**How invented statistics are prevented:** the model can only map words to a fixed list of concepts.
It sends no text to the fan. The same "every word accounted for" check runs on its mapping, so it
cannot drop a condition such as "against spin" and answer a simpler question.

### Summaries, providers and cost

- **Innings summary:** code picks three highlights and saves them at once. The model may reword
  them; a rewording that changes a name or a number is discarded.
- **Providers:** any OpenAI-compatible API (Groq by default), with an optional second provider.
- **Limits:** per-minute and per-day caps stored in `llm_usage`, and a circuit breaker for a failing
  provider. Without a key, the app uses built-in lines and local rules.

The win estimate shown in the app is a calculation (`shared/winprob.js`), not a model.

---

## 7. Authentication and security

```mermaid
sequenceDiagram
  autonumber
  participant C as Browser
  participant API as API
  participant DB as PostgreSQL

  C->>API: POST login (email, password)
  API->>DB: verify scrypt hash, create session
  API-->>C: access token (body) and refresh cookie
  C->>API: request with Bearer token
  API->>DB: load session and user (cached 25 s)
  API-->>C: allowed, or 401 or 403
  C->>API: POST refresh (cookie)
  API->>DB: mark old token used, issue the next
  API-->>C: new access token and cookie
```

- **Tokens:** the access token (2 h) is held only in memory. The refresh token is an `HttpOnly`,
  `SameSite=Strict` cookie, `Secure` in production, rotated on use. Reuse after a 10 s grace period
  revokes the session. Only its hash is stored.
- **Revocation:** every authenticated request checks its session, so logout, bans and role changes
  apply at once on that instance and, through the bus, on others.
- **Sign-in lifetime:** it lasts while the site is open and ends when the last tab closes.
- **Google sign-in:** server-side authorization code flow with PKCE, `state` and `nonce` in a signed
  cookie; the ID token's signature and claims are verified against Google's published keys.
  Redirect targets are limited to paths on this site.
- **Staff routes** are registered through one helper (`server/src/staff.js`) that checks the role
  and writes to the audit log.
- **Input:** bodies are limited to 10 KB and validated with schemas; SQL uses bound parameters;
  limits apply per account and per address; password hashing is concurrency-bounded.
- **Headers and transport:** strict Content Security Policy with no inline or third-party scripts,
  HSTS in production, and verified TLS certificates for hosted databases.

---

## 8. Data model

SQL migrations in `server/src/db/migrations` run once each, in name order, in one transaction under
an advisory lock.

### Relationships: fans and what they do

```mermaid
erDiagram
  direction LR
  users ||--o{ sessions : has
  sessions ||--o{ refresh_tokens : issues
  users ||--o{ email_tokens : receives
  users ||--o{ predictions : makes
  users ||--o{ chat : writes
  chat |o--o{ chat : "replied to by"
  chat ||--o{ chat_reactions : gets
  chat ||--o{ chat_reports : gets
  users ||--o{ chat_reactions : adds
  users ||--o{ chat_reports : files
  users ||--o{ user_blocks : blocks
  users ||--o{ leagues : owns
  leagues ||--o{ league_members : includes
  users ||--o{ league_members : joins
  users |o--o{ push_subscriptions : owns
```

### Relationships: matches, teams and players

```mermaid
erDiagram
  direction LR
  tournaments |o--o{ matches : groups
  teams |o--o{ matches : "plays or wins"
  matches |o--o{ matches : "keeps history of"
  matches ||--o{ balls : records
  matches ||--o{ summaries : has
  matches ||--o{ predictions : receives
  matches ||--o{ chat : hosts
  matches |o--o{ push_subscriptions : "followed by"
  teams ||--o{ players : has
  teams ||--o{ match_players : fields
  matches ||--o{ match_players : "lines up"
  players ||--o{ match_players : "appears as"
  matches ||--o{ player_match_stats : produces
  players ||--o{ player_match_stats : earns
  teams ||--o{ player_match_stats : "counts for"
```

### Accounts

```mermaid
erDiagram
  direction LR
  users {
    serial id PK
    text email UK
    text name
    text password_hash "null for Google-only"
    text google_sub UK "nullable"
    text role "fan, moderator or admin"
    timestamptz email_verified_at
    timestamptz banned_until
    timestamptz muted_until
    timestamptz created_at
  }
  sessions {
    uuid id PK
    int user_id FK
    timestamptz created_at
    timestamptz last_used_at
    timestamptz expires_at
    timestamptz revoked_at
    text revoked_reason
    text user_agent
  }
  refresh_tokens {
    text token_hash PK
    uuid session_id FK
    timestamptz created_at
    timestamptz used_at
  }
  email_tokens {
    text token_hash PK
    int user_id FK
    text purpose "verify or reset"
    timestamptz created_at
    timestamptz expires_at
    timestamptz used_at
  }
```

### Matches and balls

```mermaid
erDiagram
  direction LR
  matches {
    text id PK
    text name
    int run "which match of a repeating channel"
    int cur_innings
    int cur_over
    boolean complete
    int last_seq
    int super_overs
    bytea seed "server only"
    int seed_run
    text source "simulator, manual or provider"
    text status
    boolean repeats
    text channel_id FK "nullable"
    int tournament_id FK "nullable"
    int team_a_id FK "nullable"
    int team_b_id FK "nullable"
    int winner_team_id FK "nullable"
    text venue
    int max_overs
    int slow_mode_seconds
    timestamptz starts_at
    text result
    jsonb scorecard
    timestamptz completed_at
  }
  balls {
    text match_id PK, FK
    int seq PK
    int run
    jsonb data
  }
  summaries {
    text match_id PK, FK
    int run PK
    int innings PK
    jsonb data
  }
```

### Teams, players and statistics

```mermaid
erDiagram
  direction LR
  teams {
    serial id PK
    text name UK
    text code
    text color
    text deep
  }
  players {
    serial id PK
    int team_id FK
    text name
    int position
  }
  tournaments {
    serial id PK
    text name
    int season
  }
  match_players {
    text match_id PK, FK
    int player_id PK, FK
    int team_id FK
    text name
    int position
  }
  player_match_stats {
    text match_id PK, FK
    int player_id PK, FK
    int team_id FK
    boolean batted
    int runs
    int balls
    int fours
    int sixes
    boolean dismissed
    int balls_bowled
    int runs_conceded
    int wickets
  }
```

### Predictions and leagues

```mermaid
erDiagram
  direction LR
  predictions {
    serial id PK
    int user_id FK
    text match_id FK
    int run
    int innings
    int over
    text bucket
    text status "pending, scored or void"
    int points
    int actual
    timestamptz created_at
    timestamptz scored_at
  }
  board_days {
    text scope PK
    int user_id PK
    date day PK
    int points
    int exact
    int picks
  }
  board_totals {
    text scope PK
    text period PK
    int user_id PK
    int points
    int exact
    int picks
  }
  leagues {
    serial id PK
    text name
    text code UK
    int owner_id FK
    timestamptz created_at
  }
  league_members {
    int league_id PK, FK
    int user_id PK, FK
    timestamptz joined_at
  }
```

### Chat and moderation

```mermaid
erDiagram
  direction LR
  chat {
    serial id PK
    text match_id FK
    int run
    int user_id FK
    int reply_to FK "nullable"
    text name
    text text
    timestamptz created_at
    timestamptz removed_at
    text removed_reason
  }
  chat_reactions {
    int message_id PK, FK
    int user_id PK, FK
    text reaction PK
  }
  chat_reports {
    int message_id PK, FK
    int reporter_id PK, FK
    text reason
    timestamptz created_at
    timestamptz resolved_at
  }
  user_blocks {
    int blocker_id PK, FK
    int blocked_id PK, FK
    timestamptz created_at
  }
```

### Notifications, jobs and operations

```mermaid
erDiagram
  direction LR
  push_subscriptions {
    text endpoint PK
    text match_id FK "nullable"
    int user_id FK "nullable"
    jsonb data
    text_array events
    int_array teams
    smallint quiet_from
    smallint quiet_to
    text tz
    text lang
    timestamptz last_sent_at
  }
  jobs {
    bigserial id PK
    text kind
    jsonb payload
    text status "queued, running or failed"
    int attempts
    timestamptz run_at
    timestamptz locked_at
    text last_error
    timestamptz created_at
  }
  llm_usage {
    date day PK
    text task PK
    int calls
    int failures
    int rejected
  }
  commentary_templates {
    serial id PK
    text outcome
    text text
    timestamptz created_at
  }
  commentary {
    text hash PK
    text text
    timestamptz created_at
  }
  audit_log {
    bigserial id PK
    timestamptz at
    int actor_id
    text actor_role
    text action
    text target
    jsonb detail
  }
  settings {
    text key PK
    jsonb value
  }
  schema_migrations {
    text name PK
    timestamptz applied_at
  }
```

### Design notes

- **`matches` has two kinds of row:** a live channel (`channel_id` is null, for example `demo`) and
  the record of one finished match of a repeating channel.
- **`balls` is append-only.** A correction is a new row with its own `seq`; the run is replayed from
  the log. Raw demo balls are removed after 24 hours by default, never those of the last five
  matches. Results and scorecards are kept.
- **No foreign keys on purpose:** `board_days` and `board_totals` (checking them slowed bulk
  scoring; account deletion removes the rows) and `audit_log` (history outlives accounts).
- **`commentary`** is unused, left from an earlier version.

---

## 9. Code layout

```text
shared/             Pure logic used by server and browser: scorecard, corrections,
                    buckets, win estimate, brand

server/src/
  index.js          Start-up, middleware, bus handlers, shutdown
  routes/           REST endpoints
  realtime/         WebSocket hub, slow-client policy, message bus, presence
  sim/              Leader election, simulator, ball writer
  sources/          Simulator, manual scorer and provider inputs
  core/             Sessions, predictions, boards, chat, jobs, match store
  ai/               LLM client, budgets, commentary, summaries, moderation, Ask
  db/               Pools, TLS, migrations

client/src/
  api.js            Access token and session handling
  useMatch.js       Snapshot, then WebSocket with reconnect
  pages/            One component per route
  components/       Feed, scorecard, predictions, chat, Ask
  i18n/             English and Hindi strings
```

---

## 10. Trade-offs

| Decision | Chosen | Alternative | Why, and what it costs |
|---|---|---|---|
| Hosting | One service for app, API and sockets | Frontend on a CDN host, API elsewhere | Same-origin cookies and a strict policy with no CORS. Both scale and deploy together, and the free plan sleeps when idle |
| Realtime transport | Native WebSockets (`ws`) | Socket.IO, or server-sent events | Small protocol that matches the contract exactly. Reconnect, rooms and heartbeat are our own code |
| Database | PostgreSQL | MongoDB | Transactions, row locks and unique keys enforce sequencing and prediction locking. Ball details sit in JSONB, so ad-hoc analysis of them is slower |
| Ball storage | Append-only event log and one shared reducer | A table per batter and bowler figure | Replay and corrections come naturally and server and browser agree. Figures for history must be materialised when a match ends |
| Reads | Active matches held in memory | Query the database every time | Replays and scorecards do not wait on the database. Each instance holds its own copy and must stay in step |
| Ordering | Commit, then broadcast | Broadcast first | No phantom balls. Delivery waits for the database round trips |
| Scoring | Inside the ball's transaction | A background job | Scores and ball can never disagree. A very large over delays that ball |
| Queue and leader | PostgreSQL (`SKIP LOCKED`, advisory lock) | Kafka, RabbitMQ or BullMQ | No extra service, and jobs commit with the data. Lower ceiling; jobs run at least once, so handlers must tolerate repeats |
| Fan-out between instances | Redis pub/sub, optional | Always require Redis | One instance needs only PostgreSQL. Pub/sub does not store messages, so the once-a-second database read covers lost balls |
| Catch-up | Every entry, or a snapshot for `v=2` clients far behind | Always replay everything | Bounded work after long absences without changing the contract. Two code paths |
| Commentary | Templates in advance, live model only for wickets | A model call per ball | Instant, within free quotas. Phrasing repeats more |
| Ask | Code computes answers | The model answers from the data | Cannot invent figures. Narrower: unusual questions are refused |
| Moderation | Local rules, inline model, recheck on timeout | Model only | Chat keeps working if the model is slow. A message may be visible briefly before removal |
| Sessions | Server-side sessions with short tokens | Long-lived stateless JWT | Instant logout and ban. A session lookup per request, cached for 25 s |
| Google sign-in | Own server-side flow | Passport or Google's client SDK | No new dependency and no third-party script. More security code to maintain |

---

## 11. Scaling: what breaks first at 100,000 fans

### Measured

One server instance, on a developer machine with Docker. Method and full tables are in
[docs/load-test.md](docs/load-test.md).

| Server limit | Result |
|---|---|
| 0.1 CPU (free plan size), 50 clients with sign-ups | Worst ball delivery 0.2–0.5 s |
| 0.1 CPU | About 500 watching; at 1,000 balls took over 1 s in one of two runs |
| 1 CPU, 5,000 fans | Ball delay p99 193 ms; all back after a mass disconnect, slowest 1% in 10 s |
| 1 CPU, 10,000 fans | Ball delay p99 273 ms; 71 fans not back within 40 s |

### Order of failure

The order below is an estimate from those measurements; 100,000 fans has not been tested.

| # | What gives way | Why | What to do |
|---|---|---|---|
| 1 | Socket writes on one process | Every ball is one write per viewer; about half the CPU at 5,000 fans | About 20 `web` instances of 1 CPU behind a load balancer, with Redis and a separate `worker` |
| 2 | Reconnect storms | A network blip brings everyone back together | Already: random delays, snapshots, connection cap, gradual shutdown. Add: a CDN for scorecard and balls |
| 3 | Prediction spikes | Writes arrive just before each over, and scoring runs inside the ball's transaction | Batch prediction writes, pool connections, move bulk scoring out of the ball write |
| 4 | Sign-ups | Each password hash costs 41 ms of a core | More CPU; hashing is already queued so balls are not delayed |
| 5 | Chat | Messages grow with the audience, and each goes to everyone | Split rooms or sample messages |
| 6 | LLM quota | Fixed provider limits | Already capped and optional; the feed does not depend on it |

The live deployment is capped at 500 sockets (`WS_MAX_CONNECTIONS` in `render.yaml`).

---

## 12. Testing

| Suite | Covers | Command |
|---|---|---|
| Unit | Scoring rules, AI checks, statistics | `npm test` |
| Integration | The server with real PostgreSQL and Redis | `npm run test:integration` |
| Contract | The public API, as a black box | `npm run test:contract` |
| Load | 50 clients receiving every ball during sign-ups | `npm run test:load` |
| Scale | Two instances delivering the same balls and chat | `npm run test:scale` |
| Browser | End-to-end flows and accessibility checks | `npm run test:ui` |
| Lint and types | Code and JSDoc types | `npm run lint`, `npm run typecheck` |

The contract and load tests create accounts and chat messages on the server they point at
(`BASE_URL`).

---

## 13. Known limitations

- **Old balls:** for the live `demo` match, `since=` replays from the last five matches held in
  memory. A request older than that starts at the oldest ball held.
- **Live link:** the 50-client, 1-second test has not been run against the deployment.
- **One instance** runs on Render's free plan. It sleeps when idle, and the demo stops while it
  sleeps.
- **Untested with real services:** push delivery, email delivery, a screen reader, a real phone.
- **Shortened matches** take a typed target; there is no DLS calculation.
- **The external data provider** adapter is a stub that reads a local file.
- **The Hindi interface** needs review by a fluent reader; commentary and AI text are English only.
