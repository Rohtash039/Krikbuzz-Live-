# README corrections to make when asked

**All applied:** README.md was rewritten on 26 December 2026. Kept for the history; safe to delete.

Things the current README says that are no longer true (branch `production`, Phase 1).

- **Database:** `schema.sql` is now versioned migrations in `server/src/db/migrations`.
- **Commentary / "AI quota and failure":** lines are no longer generated in batches and cached
  by ball. The LLM writes templates per outcome; live lines only for wickets; daily caps.
  The demo no longer cycles three identical seeded matches.
- **"How is the AI stopped from inventing stats?":** commentary and summaries now use a closed
  vocabulary. Ask refuses unless one query accounts for every word; the LLM only translates words.
- **Predictions:** mention the per-run secret seed.
- **Chat:** moderation covers Devanagari and threats; late rechecks retract messages
  (`chat_removed` WebSocket message); `mc`/`bc` depend on context.
- **Admin:** created once from env; `npm run admin:reset` changes the password.
- **Summaries:** AI version only when watched or first opened.
- **Commands:** `test:integration`, `test:ui`, `coverage`, `llm:limits`, `admin:reset`.
- **Ask:** new queries (highest partnership, economy, overs, powerplay, score after N, ...).

## Phase 2
- **Auth:** 2-hour access tokens backed by server sessions, rotating `HttpOnly` refresh cookie;
  the UI no longer keeps tokens in storage. New: `/api/auth/refresh`, `/logout`, `/logout-all`.
- **Database TLS:** verified for hosted databases; `DATABASE_CA` or `DATABASE_TLS_INSECURE`.
- **Headers:** strict CSP, HSTS in production. `CLIENT_IP_HEADER` behind a proxy.
- **Accounts:** email verification (never required), forgot/reset, change password, rename,
  data export, account deletion. New: `/api/auth/{verify,resend,forgot,reset,change-password}`,
  `PATCH|DELETE /api/me`, `GET /api/me/export`.
- **Email:** development logs the link; production needs `BREVO_API_KEY`, `EMAIL_FROM` and a public
  URL. Real delivery has not been tried.
- **Roles:** `moderator` added (can remove chat messages). Admin-only API to list users, set roles,
  ban and unban, and read the audit log: `/api/admin/*`. No screens for those yet.
- **Push:** removing or replacing a subscription now needs its `keys.auth`.

## Phase 3
- **Matches:** teams, players, tournaments and match history; the demo plays a 15-match round
  robin, keeps every scorecard and keeps raw balls for `DEMO_BALL_RETENTION_HOURS`.
- **Scoring by hand:** admin API to create and start matches, `POST /api/matches/:id/events` and
  `/corrections`; `scripts/replay-provider.js` is the data-provider stub.
- **Rules:** super overs, free hits, all dismissals, retirements, reduced overs (no DLS).
- **Pages:** real URLs (`/matches`, `/matches/:id`, teams, players, tournaments, profile, admin,
  scorer console). `shared/site.js` sets what `/` shows. New: `npm run test:regression`.

## Phase 4
- **Language:** English and Hindi interface (`client/src/i18n`). The Hindi needs review by a fluent reader.
- **Predictions:** leaderboards by match, week and all time (first 50 picks a day on the last two),
  accuracy, streaks, badges, private leagues (`/leagues`).
- **Chat:** replies, reactions, reports, blocking, deleting your own, older messages; `/moderate`
  page with mute, short bans and slow mode (moderators can now ban fans for up to 7 days).
- **Alerts:** events, teams, quiet hours; sent from the job queue (`PUSH_WORKER`).
- **Match:** win estimate, partnerships, bowling bars, key moments, scorecard image.
- **App:** install prompt, update notice, last-updated time when offline.
- New settings: `LIMIT_LEAGUE_JOIN_PER_USER`, `PUSH_WORKER`.

## Phase 5
- **Scale:** connection cap, slow clients dropped, snapshots and batched chat for `v=2` clients,
  spread-out reconnects, shared one-second reads, compression, ETags. Numbers: `docs/load-test.md`.
- **Processes:** `ROLE=web|worker|all` (split roles need Redis); clean shutdown.
- **Jobs:** one Postgres queue for email, alerts, moderation, summaries and wicket lines, with
  retries and dead-lettering; `GET/POST/DELETE /api/admin/jobs`.
- **Leaderboards** are kept as scoring happens: `npm run leaderboard:verify` / `:rebuild`.
- **HTTP:** every error has a `code`; real 404s; `robots.txt`; `?limit=` on balls, `?before=` on
  my predictions.
- **AI:** daily caps for Ask and moderation, a circuit breaker, `GET /api/admin/ai`.
- **Database:** time limits, a connection set aside for writing balls, `docs/backup.md`,
  `node scripts/explain.js`. A hosted database needs a session-mode connection.
- New settings are listed in `.env.example`.
