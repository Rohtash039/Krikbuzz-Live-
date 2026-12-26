# Krikbuzz Live — Architecture

This document describes the system architecture, data model, real-time protocol, security model, and key engineering trade-offs of **Krikbuzz Live**.

- **Live deployment:** <https://krikbuzz-live-4hyv.onrender.com>
- **Repository:** <https://github.com/Rohtash039/Krikbuzz-Live-.git>

---

## 1. High-Level System Architecture

Krikbuzz Live runs as a single-origin Node.js application (Express 5 + `ws`) serving the compiled React 19 SPA (`client/dist`), REST API (`/api/*`), and WebSocket endpoint (`/ws`). The process can run combined (`ROLE=all`, the default on Render) or split horizontally into `ROLE=web` and `ROLE=worker` processes coordinated through PostgreSQL and Redis.

```mermaid
flowchart TB
  subgraph Clients["Browser / PWA Clients"]
    SPA["React 19 SPA\n(Vite, i18n en/hi, SW offline cache)"]
    WSClient["WebSocket Client\n(/ws?matchId=...&since=seq&v=2)"]
  end

  subgraph Edge["Host / TLS Proxy (Render)"]
    HTTPS["HTTPS + WSS\nStrict CSP, HSTS, Compression"]
  end

  subgraph App["Node.js 24 Server (ROLE=all | web | worker)"]
    API["Express 5 REST API\n(Auth, Matches, Predictions, Chat, Leagues, Admin)"]
    Hub["WebSocket Hub\n(Snapshot / Replay, Backpressure, Chat Batching)"]
    Store["In-Memory Match Store\n(Sequence Log + Derived Scorecard)"]
    Sim["Simulator / Manual Scorer\n(PG Advisory Lock Leader)"]
    Worker["Background Job Worker\n(FOR UPDATE SKIP LOCKED)"]
    AI["AI Layer\n(Commentary, Summaries, Ask, Moderation)"]
  end

  subgraph Data["State & Coordination"]
    PG[("PostgreSQL 17\n(Source of Truth + Migrations 001–019)")]
    Redis[("Redis (Optional)\nPub/Sub Bus for Multi-Instance")]
  end

  subgraph External["External Services (Optional)"]
    Google["Google OAuth 2.0 / OIDC\n(JWKS RS256 Verification)"]
    LLM["Groq / Gemini Fallback\n(OpenAI-Compatible API)"]
    Brevo["Brevo Email API\n(Verify & Password Reset)"]
    Push["Web Push (VAPID)"]
    Ops["Sentry / Alert Webhook"]
  end

  SPA -- "HTTPS /api/*" --> HTTPS
  WSClient -- "WSS /ws" --> HTTPS
  HTTPS --> API
  HTTPS --> Hub

  API --> PG
  API --> Store
  API --> Google
  API --> AI
  Hub --> Store

  Sim -- "Commit ball + lock predictions" --> PG
  Sim --> Store
  Store -- "Broadcast committed event" --> Hub
  Store <--> Redis
  Hub <--> Redis

  Worker <--> PG
  Worker --> LLM
  Worker --> Brevo
  Worker --> Push
  AI --> LLM
  App --> Ops
```

### Process Roles

| `ROLE` | Responsibility | Coordination Required |
|---|---|---|
| `all` (default) | Serves HTTP, WebSockets, ball simulator, and background jobs in one process | PostgreSQL only (Render free plan) |
| `web` | Serves HTTP API, SPA static assets, and WebSocket connections | PostgreSQL + `REDIS_URL` |
| `worker` | Runs the leader-elected ball simulator and durable job queue worker | PostgreSQL + `REDIS_URL` |

---

## 2. Real-Time Ball Delivery Flow

Every delivery, correction, and scorer entry receives a monotonically increasing integer `seq`. **No event is broadcast until its PostgreSQL transaction commits**, so reconnecting clients never see phantom balls or lose committed ones.

```mermaid
sequenceDiagram
  autonumber
  participant S as Simulator / Manual Scorer
  participant DB as PostgreSQL
  participant M as Match Store
  participant H as WebSocket Hub
  participant C as Client (useMatch)

  S->>DB: BEGIN transaction
  S->>DB: SELECT ... FROM matches FOR UPDATE (lock match row)
  S->>DB: INSERT INTO balls (match_id, seq, run, data)
  S->>DB: UPDATE predictions / board_days / board_totals (if over closed)
  S->>DB: UPDATE matches SET last_seq = seq, cur_over = ..., cur_innings = ...
  S->>DB: COMMIT
  DB-->>S: Committed

  S->>M: Apply event to in-memory state
  M->>H: broadcastBall(matchId, event)
  H-->>C: Push JSON event over /ws (or publish via Redis to other instances)

  Note over C,H: Reconnect / Catch-up Protocol (v=2)
  C->>H: Connect /ws?matchId=demo&since=120&v=2&r=1
  alt Gap <= WS_SNAPSHOT_BEHIND (120)
    H-->>C: Replay missed events (seq > 120) in order
  else Gap > 120
    H-->>C: Send single snapshot message + continue live stream
  end
  C->>API: GET /api/matches/demo/catch-up (jittered 0–3s)
  API-->>C: Summaries, leaderboard, latest chat page
```

### Backpressure Protection

Each WebSocket socket enforces tiered output-buffer thresholds (`server/src/config.js`):

1. **`WS_SHED_BYTES` (256 KB):** Drop non-critical frames (chat, leaderboard updates); **never drop balls**.
2. **`WS_SLOW_BYTES` (1 MB for `WS_SLOW_MS` = 15 s):** Disconnect slow consumer so it reconnects with a snapshot.
3. **`WS_HARD_BYTES` (8 MB):** Immediate disconnect to protect process memory.
4. **Chat batching:** Rapid bursts of chat messages are coalesced over `WS_CHAT_BATCH_MS` (250 ms).

---

## 3. Data Model

All schema changes are managed by idempotent, transactional SQL migrations (`server/src/db/migrations/001_baseline.sql` through `019_google_auth.sql`) guarded by a PostgreSQL advisory lock (`pg_advisory_xact_lock(727001)`).

### Entity-Relationship Diagram

```mermaid
erDiagram
  users ||--o{ sessions : "has"
  sessions ||--o{ refresh_tokens : "rotates"
  users ||--o{ email_tokens : "receives"
  users ||--o{ predictions : "places"
  users ||--o{ chat : "posts"
  users ||--o{ chat_reactions : "reacts"
  users ||--o{ chat_reports : "reports"
  users ||--o{ user_blocks : "blocks"
  users ||--o{ leagues : "owns"
  users ||--o{ league_members : "joins"
  users ||--o{ push_subscriptions : "owns"

  leagues ||--o{ league_members : "contains"

  teams ||--o{ players : "has squad"
  tournaments ||--o{ matches : "groups"
  teams ||--o{ matches : "team_a / team_b / winner"
  matches ||--o{ matches : "channel_id (history)"
  matches ||--o{ match_players : "frozen XI"
  matches ||--o{ balls : "logs events"
  matches ||--o{ predictions : "tracks"
  matches ||--o{ chat : "hosts"
  matches ||--o{ summaries : "summarises"
  matches ||--o{ player_match_stats : "records"
  matches ||--o{ push_subscriptions : "notifies"

  chat ||--o{ chat : "reply_to"
  chat ||--o{ chat_reactions : "has"
  chat ||--o{ chat_reports : "flagged by"

  users {
    serial id PK
    text email UK
    text name
    text password_hash "nullable (Google-only)"
    text google_sub UK "nullable"
    text role "fan | moderator | admin"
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
    text purpose "verify | reset"
    timestamptz expires_at
    timestamptz used_at
  }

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

  matches {
    text id PK
    text name
    int run
    int cur_innings
    int cur_over
    boolean complete
    int last_seq
    int super_overs
    bytea seed "server-only"
    int seed_run
    text source "simulator | manual | provider"
    text status "scheduled | live | innings_break | completed | abandoned"
    boolean repeats
    text channel_id FK
    int tournament_id FK
    int team_a_id FK
    int team_b_id FK
    int winner_team_id FK
    text venue
    int max_overs
    int slow_mode_seconds
    timestamptz starts_at
    text result
    jsonb scorecard
    timestamptz completed_at
  }

  match_players {
    text match_id PK
    int player_id PK
    int team_id FK
    text name
    int position
  }

  player_match_stats {
    text match_id PK
    int player_id PK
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

  balls {
    text match_id PK
    int seq PK
    int run
    jsonb data
  }

  summaries {
    text match_id PK
    int run PK
    int innings PK
    jsonb data
  }

  predictions {
    serial id PK
    int user_id FK
    text match_id FK
    int run
    int innings
    int over
    text bucket
    text status "pending | scored | void"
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

  chat {
    serial id PK
    text match_id FK
    int run
    int user_id FK
    int reply_to FK
    text name
    text text
    timestamptz created_at
    timestamptz removed_at
    text removed_reason
  }

  chat_reactions {
    int message_id PK
    int user_id PK
    text reaction
  }

  chat_reports {
    int message_id PK
    int reporter_id PK
    text reason
    timestamptz created_at
    timestamptz resolved_at
  }

  user_blocks {
    int blocker_id PK
    int blocked_id PK
    timestamptz created_at
  }

  leagues {
    serial id PK
    text name
    text code UK
    int owner_id FK
    timestamptz created_at
  }

  league_members {
    int league_id PK
    int user_id PK
    timestamptz joined_at
  }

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
    text status "queued | running | failed"
    int attempts
    timestamptz run_at
    timestamptz locked_at
    text last_error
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
  }

  commentary {
    text hash PK
    text text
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
```

### Table Groups & Design Notes

| Group | Tables | Purpose |
|---|---|---|
| **Identity & Sessions** | `users`, `sessions`, `refresh_tokens`, `email_tokens` | Supports email/password (async `scrypt`) and Google OAuth 2.0 (`google_sub`, nullable `password_hash`). Refresh tokens are stored hashed and rotated on every refresh; token reuse revokes the entire session. |
| **Match Catalogue & Log** | `teams`, `players`, `tournaments`, `matches`, `match_players`, `player_match_stats`, `balls`, `summaries` | A `matches` row is either a live channel (`channel_id IS NULL`) or an immutable finished run of a repeating channel (`demo`). `balls` stores an append-only JSONB event log keyed by `(match_id, seq)`. `seed` is server-only so future balls cannot be predicted. |
| **Predictions & Leaderboards** | `predictions`, `board_days`, `board_totals` | `predictions` enforces one pick per `(user_id, match_id, run, innings, over)`. Pre-aggregated `board_days` and `board_totals` keep leaderboard reads `O(limit)` instead of summing all predictions; they intentionally omit foreign keys to `users` to avoid per-row FK checks during bulk over scoring (account deletion cleans them explicitly). |
| **Social & Moderation** | `chat`, `chat_reactions`, `chat_reports`, `user_blocks`, `leagues`, `league_members` | Chat is scoped per `(match_id, run)` so each repeating demo match starts clean while preserving old lines for reports and exports. Moderated messages use soft removal (`removed_at`, `removed_reason`). |
| **Notifications & Ops** | `push_subscriptions`, `jobs`, `llm_usage`, `commentary`, `commentary_templates`, `audit_log`, `settings` | Durable job queue (`jobs`) supports retries and dead-letter parking (`status = 'failed'`). `llm_usage` persists per-UTC-day caps across restarts. `audit_log` intentionally stores actor IDs without FKs so staff history outlives deleted accounts. |

---

## 4. Application Modules

```text
shared/                     Pure logic shared between server and client
├── brand.js                Single source of truth for name, colors, slug
├── scorecard.js            Deterministic state reducer (applyEvent)
├── corrections.js          Event replay & validation for scorer edits
├── winprob.js              Heuristic win-probability model
├── buckets.js              Prediction run-range buckets & scoring
├── teams.js                Seeded team colors & codes
├── site.js                 Route matching & canonical URLs
└── errors.js               Error message → i18n code mapping

server/src/
├── index.js                Boot sequence, middleware, WS attach, shutdown
├── auth.js & cookies.js    scrypt hashing, JWT verification, strict cookies
├── config.js               Environment validation & defaults
├── security.js             Strict CSP, HSTS, COOP, nosniff headers
├── schemas.js & openapi.js Zod input schemas + generated OpenAPI 3.1
├── core/                   Domain services (store, sessions, google, totals, chat, jobs, leagues, records)
├── ai/                     LLM client, breaker, budget, templates, validator, grounded Ask, moderation
├── realtime/               Pub/sub bus (in-memory or Redis), WS hub, presence
├── sim/                    Leader election, deterministic seeded simulator, ball writer
└── routes/                 REST route modules mounted in routes/index.js

client/src/
├── App.jsx & lib/router.jsx Lightweight SPA shell & History API router
├── api.js                  In-memory access token, refresh lock, tab sync
├── useMatch.js             Snapshot → WS v2 replay/reconnect hook
├── pages/                  Match, Matches, Login, Team, Player, Tournaments, Profile, Leagues, Admin, Score, Moderate, Legal
├── components/             Feed, Hero, Scorecard, Insights, Predict, Chat, Ask, Alerts, AuthForm, AccountDialog
└── i18n/                   Full English (en) & Hindi (hi) parity checked by tests
```

---

## 5. Authentication & Security Model

- **Session architecture:** Short-lived HS256 JWT access tokens (`ACCESS_TOKEN_TTL=2h`) live **only in JS memory** (`client/src/api.js`), never `localStorage`. Renewal uses an `HttpOnly`, `SameSite=Strict`, `Secure` (in production) session cookie (`krik_rt`) with refresh-token rotation and reuse detection.
- **Session lifetime:** Sign-ins stay alive across reloads and sibling tabs via `sessionStorage` + the Web Locks API, and end when the last tab/browser closes. Every API request checks the server-side session cache (invalidated across instances within seconds via Redis or ≤ 25 s via TTL).
- **Google OAuth 2.0 / OIDC (`server/src/core/google.js`):**
  - Server-side Authorization Code flow with **PKCE (`S256`)**, random `state`, and `nonce` stored in an HMAC-signed `HttpOnly`, `SameSite=Lax` cookie (`krik_oauth`).
  - Verifies Google's `id_token` RS256 signature against Google's published JWKS (`oauth2/v3/certs`), checking `iss`, `aud`, `exp`, `nonce`, and `email_verified`.
  - Links existing accounts by verified email or creates a passwordless Google account (`password_hash = NULL`).
  - Strictly validates `next` redirect targets to relative same-site paths to prevent open redirects.
- **Content Security Policy:** `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' ws://<host> wss://<host>; frame-ancestors 'none'`. No inline scripts or third-party auth JS SDKs are loaded.
- **Database TLS (`server/src/db/tls.js`):** Non-local Postgres connections always require `rejectUnauthorized: true` (stripping query-string `sslmode` overrides), with `DATABASE_CA` supporting PEM text or file paths.
- **Input validation & rate limiting:** Every route validates via Zod (`schemas.js`), every error maps to an i18n code (`errors.js`), and login/signup/mail/ask/push/WebSocket endpoints apply per-IP and per-user limits. Scrypt password hashing is concurrency-bounded (`HASH_CONCURRENCY=2`, `HASH_QUEUE=500`) so auth bursts cannot starve the ball feed.

---

## 6. AI Layer & Guardrails

AI enhances commentary, innings summaries, natural-language match queries (`Ask`), and chat moderation — while **never blocking the live feed** and **degrading gracefully** when no API key is configured.

- **Commentary:** Pre-generates outcome-keyed templates (`commentary_templates`) validated by deterministic fact/word rules (`ai/validator.js`). Live LLM lines are requested only for wickets while viewers are connected. Source origin (`ai_live`, `ai_template`, `builtin`) is retained internally on each ball record.
- **Grounded Ask:** Intents are parsed to structured match queries (`ai/ask/parse.js`) and answered strictly from stored match state. Unknown questions fall back to the LLM solely to map the wording to an allowed query; the model never invents facts or numbers.
- **Moderation:** Fast local blocklist rejects abusive text immediately (`422`); borderline messages can be rechecked asynchronously by the LLM worker and soft-retracted over WebSocket if flagged.
- **Reliability:** Persistent daily caps (`llm_usage`), circuit breaker (`ai/breaker.js`), and automatic fallback from primary (Groq) to secondary (Gemini) OpenAI-compatible provider.

---

## 7. Key Architectural Trade-Offs

| Decision | Chosen Approach | Alternative Considered | Rationale & Trade-Off |
|---|---|---|---|
| **Deployment Topology** | Single-origin Render Web Service serving SPA + API + WS | Split Vercel (frontend) + Render (backend) | **Pros:** Same-origin cookies (`SameSite=Strict`), strict CSP, native `/ws` proxying, and seamless Google OAuth redirects with zero CORS complexity. **Cons:** Frontend and backend scale/deploy together; free Render tier sleeps when idle. |
| **Leader Election & Job Queue** | PostgreSQL advisory lock + `jobs` table (`SKIP LOCKED`) | Dedicated broker (Kafka / RabbitMQ / BullMQ) | **Pros:** Zero extra infrastructure to run or pay for; transactional coupling between match writes and job creation. **Cons:** Lower throughput ceiling than Kafka; requires careful pool sizing (`PG_POOL_MAX`). |
| **Auth Sessions** | Server-side sessions + short-lived in-memory JWT + rotating `HttpOnly` cookie | Stateless long-lived JWT in `localStorage` | **Pros:** Instant logout/ban enforcement, XSS-resistant refresh token, reuse detection. **Cons:** Requires session lookup (mitigated by 25 s in-memory cache + pub/sub invalidation). |
| **Google Sign-In** | Custom server-side OAuth 2.0 + PKCE + JWKS verification (Node `crypto` + `fetch`) | Passport.js or Google Identity Services client SDK | **Pros:** Zero new npm dependencies; preserves strict `script-src 'self'` CSP; full control over linking and session cookies. **Cons:** More security-sensitive code maintained in-house. |
| **Ball Log Representation** | Append-only `balls (match_id, seq, run, data JSONB)` + shared JS reducer | Fully normalized relational tables per ball/batsman/bowler event | **Pros:** Corrections are cleanly appended and replayed identically on client and server via `shared/scorecard.js`; schema stays stable across event types. **Cons:** Ad-hoc SQL analytics over ball details are slower; solved by materializing `player_match_stats` and `scorecard` JSONB at match completion. |
| **Leaderboard Reads** | Pre-aggregated `board_days` & `board_totals` (no FK to `users`) | `SUM()` / `GROUP BY` over `predictions` on every read | **Pros:** Fast, predictable leaderboard queries and fast bulk over scoring even with 5,000 picks/over. **Cons:** Dual-write consistency burden; mitigated by `npm run leaderboard:verify` and `leaderboard:rebuild`. |
| **WebSocket Catch-Up** | Bounded replay (`since=seq`) switching to single `snapshot` past 120 events | Always replay every ball from `seq=0` or force HTTP reload | **Pros:** Zero dropped balls during short drops; bounded reconnect payload after long outages. **Cons:** Slightly more client/server state-machine logic (`useMatch.js`). |
| **AI Commentary Strategy** | Validated outcome templates + live LLM only on watched wickets | Calling LLM for every single delivery | **Pros:** Cuts LLM cost/latency dramatically; works within free quotas; feed never waits on an external API. **Cons:** Less unique phrasing on routine dots and singles. |

---

## 8. Scaling Path & Known Limitations

- **Horizontal scaling:** Add Redis (`REDIS_URL`), split into `ROLE=web` replicas behind a load balancer and `ROLE=worker` instances. Ball broadcast, read-cache invalidation, chat events, and auth revocations fan out over Redis pub/sub while PostgreSQL guarantees single-leader simulation and exactly-once job claiming.
- **Connection pooling:** On hosted Postgres (e.g., Supabase), Render requires the **IPv4 Session Pooler** (port `5432`) rather than the IPv6 direct connection or Transaction Pooler (because of session-level advisory locks). Keep `PG_POOL_MAX` sized below the database session pool limit (overlapping deploys briefly double connections).
- **Current limitations:**
  - Single-instance free Render plan sleeps after idle periods, pausing the continuous demo simulator.
  - Reduced-over targets are manually entered (no DLS calculation).
  - External live-data provider adapter (`server/src/sources/provider.js`) is currently a local-file stub.
  - Server-side `sessions` revocation on another device takes effect on the next request/refresh rather than instantly closing an idle read-only socket.
