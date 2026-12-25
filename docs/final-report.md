# Final report

26 December 2026. All six phases are committed on the local branch `production`. Nothing has been
pushed or deployed. The commits for Phases 4 to 6 were made afterwards, from a copy saved at each
step, so they all carry the same date. Each passes its own unit tests and builds.

**The one thing that matters most before grading:** there is no live link yet. Push and
deploy, then run `BASE_URL=<your link> npm run test:load` and `npm run test:contract`.

**Done** means built and checked by the named test. **Partly** says what is missing. Test files are
under `tests/` (`u/` unit, `i/` integration, `ui/` browser).

## The original assignment

| Item | State | Proof |
|---|---|---|
| Contract endpoints and WebSocket | Done | `contract/api.test.js` via `npm run test:regression` |
| M1 Auth and roles | Done | `i/sessions`, `i/roles` |
| M2 Sequenced balls and scorecard | Done | `u/scorecard`, `u/cricket` |
| M3 Fan-out within 1 s, replay | Done locally | `tests/load/fifty-clients.js`, `i/sockets`; not run against a live link |
| M4 Predictions and leaderboard | Done | `i/social`, `i/leaderboard`, contract |
| M5 Chat, limit, moderation | Done | `i/chat`, `i/moderation`, contract |
| M6 Commentary and Ask | Done | `u/commentary`, `u/ask`, `i/ask-llm` |
| M7 Mobile UI, states, accessibility | Done | `ui/layout`, `ui/accessibility` |
| G1 Two instances with Redis | Done | `npm run test:regression` (last part) |
| G2 Innings summary | Done | `i/summaries` |
| Bonus: wicket push | Partly: delivery by a real push service never tried | `i/notify`, `ui/alerts` |
| Bonus: offline PWA | Done | `ui/pwa` |
| Bonus: voice Ask | Partly: no automated test, needs a browser with speech recognition | `client/src/components/Ask.jsx` |
| Live link | **Skipped so far** (you chose to deploy at the end) | — |

## Phase 1: the known defects

| Item | State | Proof |
|---|---|---|
| 1.1 Predictions could be cheated | Done | `i/seeds`, `u/scorecard` "only its own secret reproduces it" |
| 1.2 Commentary cache after that fix | Done | `u/commentary`, `i/commentary` |
| 1.3 Moderation failed open | Done | `u/moderation`, `u/rules`, `i/moderation` |
| 1.3 Labelled set, precision and recall | Done: local rules 100% precision, 100% recall (held-out, 40) and 81% (probe, 29) | `npm test`; `tests/eval/moderation.js` with a model |
| 1.4 Commentary naming outsiders | Done | `u/commentary` "hostile lines are all rejected" |
| 1.5 Ask gaps and 60+ questions | Done | `u/ask`, `u/fan` |
| 1.6 UI fixes | Done | `ui/fixes` |

## Phase 2: security and accounts

| Item | State | Proof |
|---|---|---|
| Sessions, refresh rotation, logout everywhere | Done | `i/sessions`, `ui/session` |
| Moderator role, fast revocation | Done | `i/roles`, `i/sessions` |
| Reset, verify, change password, export, delete | Partly: real email delivery never tried | `i/accounts`, `ui/account`, `ui/links` |
| Abuse limits, same answer for any email | Done | `i/limits`, `i/push`, `i/sessions` |
| CSP, HSTS, Origin check | Done | `i/headers`, `ui/security` |
| Verified database TLS | Done | `i/tls` |
| Audit log | Done | `i/roles`, `i/scorer` |

## Phase 3: many matches

| Item | State | Proof |
|---|---|---|
| Data model and migrations | Done | `i/migrations`, `i/registry` |
| History and retention | Done | `i/archive` |
| Three ball sources | Done (provider is a stub, as asked) | `i/scorer`, `i/registry` |
| Scorer console | Done | `ui/scorer`, `ui/flows` |
| Corrections | Done | `u/corrections`, `i/scorer`, `i/aftermath` |
| Extra rules, super overs | Done; reduced overs take a typed target, no DLS | `u/cricket`, `i/superover` |
| Pages with real URLs | Done | `ui/pages`, `ui/catalogue` |

## Phase 4: bringing fans back

| Item | State | Proof |
|---|---|---|
| Boards, accuracy, streaks, badges, leagues | Done | `i/social`, `u/stats`, `ui/leagues` |
| Chat features and moderator queue | Done | `i/chat`, `ui/chat`, `ui/staff` |
| Notification choices, queue in batches | Done (with a stand-in sender) | `i/notify` |
| Win estimate, moments, charts, image | Done; the estimate is checked only against the simulator | `u/insight`, `ui/insight` |
| English and Hindi | Partly: Hindi not reviewed; commentary, AI text and emails stay English | `u/i18n`, `ui/language` |
| Install, update and offline | Partly: iPhone install steps never tried on a phone | `ui/pwa` |

## Phase 5: scale and reliability

| Item | State | Proof |
|---|---|---|
| Socket cap, slow clients, drain, snapshots, batching | Done | `i/sockets`, `u/reliability` |
| Reconnect jitter | Done; the spread itself has no test | `client/src/useMatch.js` |
| `web` / `worker` / `all` | Done | `i/processes` |
| Durable queue with dead-letter | Partly: template generation still runs at start, not as a job | `i/queue-budget`, `i/jobs` |
| Stored leaderboard totals, rebuild and verify | Done | `i/leaderboard` |
| Compression, ETags, caching, pages, errors, 404s | Done | `i/http`, `i/pages`, `i/validation` |
| `EXPLAIN`, timeouts, backup and restore | Done locally; Supabase restore untried | `scripts/explain.js`, `i/database`, `docs/backup.md` |
| AI budgets, breaker, counts | Done | `i/ai-control`, `u/reliability` |
| Load tests at 50, 1,000, 5,000 | Done | `docs/load-test.md` |

## Phase 6: quality and operations

| Item | State | Proof |
|---|---|---|
| Structured logs, request ids, no personal data | Done | `i/ops`, `u/watch` |
| `/metrics`, `/api/ready`, error tracking | Done (tracking tried against a stand-in, not Sentry) | `i/ops` |
| Metrics that matter, 10-second alert | Done, also with the database stopped mid-match; send delay is commit-to-send on the server | `i/ops`, `i/outage`, `u/watch` |
| CI | Partly: **never run on GitHub**; its commands passed in a Linux container, except the two tests that start their own database (TLS, outage) | `.github/workflows/ci.yml`, `actionlint` |
| End-to-end flows | Done | `ui/flows`, `ui/chat` |
| Type safety | Partly: `shared/` strict; server strict except untyped parameters and untyped caught errors; React loosely. No `@ts-ignore`; 26 type casts (5 to `any`), 29 places declared `any`, 2 lint rules switched off on one line each | `npm run typecheck`, `npm run lint` |
| Shared schemas and OpenAPI | Done (server side); 365 recorded answers unchanged | `i/validation`, `i/openapi` |
| Accessibility, WCAG 2.2 AA | Partly: no automated violations (phone in both languages, desktop in English); skip, pick and chat by keyboard; no screen reader | `ui/accessibility` |
| Performance budget | Done, as a lab figure | `npm run perf` |
| Virtualised feeds | Partly: older overs are added on scroll, not removed again | `ui/long-match` |
| Titles and share previews | Done | `i/pages` |
| Legal pages | Done as **drafts with blanks** | `/terms`, `/privacy` |
| One brand file | Done | `i/brand` |

## The brief's working rules

| Rule | State |
|---|---|
| Plan and approval before each phase | Done |
| Small logical commits | Mostly: Phases 4–6 were committed at the end, one per step; the main Phase 5 change is one 53-file commit |
| Failing test first for bug fixes | Mostly; new features had tests written with them |
| No paid service without asking | Done: none used |
| Secrets never committed; variables in `.env.example` | Done |
| New dependencies explained | `compression`, `zod`, `prom-client`, `@sentry/node`; dev: TypeScript, ESLint, axe |

## Load and speed

Intel i5-11400H, 16 GB, Docker Desktop. Full tables: [load-test.md](load-test.md). Only the first row
was rerun on the finished code; the others were measured on Phase 5 code.

| Server | Result |
|---|---|
| 0.1 CPU, your 50-client test | Passes; worst ball 0.2–0.5 s over ten runs, all signups succeed |
| 1 CPU, 5,000 fans | Ball p99 193 ms; after a mass drop all back, slowest 1% in 10 s |
| 1 CPU, 10,000 fans | Ball p99 273 ms; recovery poor (71 not back in 40 s) |
| 0.1 CPU | About 500 watching; past 1,000 balls take over a second |

First visit, lab profile (4× slower CPU, 1.6 Mbps, 150 ms): largest paint **1.9 to 2.1 s** on a quiet
machine and **2.3 to 2.5 s** while another program was using 11 of 12 cores (budget 2.5), layout
shift **0.03** (0.1), script **106 KB** gzipped (120). Before Phase 6: 2.2 s, 0.12, 124 KB.

## Known limits, and what next

1. **Deploy and test the real thing.** Nothing has met a real network or a hosted database, where
   each ball's several round trips add delay.
2. **Signups faster than about 2 a second time out on a free server** (password hashing). Balls
   stay on time.
3. **A full free server cannot turn away a crowd:** refused fans retrying overload it. More CPU or
   more instances is the answer, not more code.
4. **Never tried:** real push and email delivery, a screen reader, a real phone, Sentry, Supabase
   restore, CI on GitHub.
5. **Next:** real-phone and screen-reader pass; a fluent Hindi reader; a lawyer for the drafts and
   the product name; batched prediction writes and a CDN before any large audience.

## Ten hard questions

**1. A fan loses signal for a minute. How do they miss nothing?**
The page keeps the last `seq` and reconnects with `since=`. In `realtime/hub.js` (the upgrade
handler) the server queues everything later and only then joins the room, in one synchronous block,
so no live ball can fall between. Far behind, a `v=2` page gets one snapshot instead. `useMatch.js`
ignores any `seq` it has seen.

**2. Two fans predict as the over starts. What stops a late pick?**
The ball writer locks the match row (`FOR UPDATE`, `sim/writer.js`); `predict` in
`core/predictions.js` takes a share lock on it. One must wait for the other, so a pick is either in
before the over starts or refused. A unique key stops a second pick.

**3. The demo repeats. Couldn't someone copy the last match?**
They could, once. Each run now has a random secret stored with the match, and the generator
(`sim/simulator.js`) derives each ball from it, so public history says nothing about the next one.
It still resumes after a restart.

**4. Two instances are running. Why is there only one simulator, and how does the other keep up?**
A Postgres advisory lock (`sim/leader.js`). Balls travel over Redis (`realtime/bus.js`); without
it each instance also reads new balls once a second (`core/store.js` `sync`).

**5. How do you know the AI is not making things up?**
It never writes numbers. Ask answers are computed and worded by code; a question must be fully
covered by one query (`ai/ask/intents.js`) or it is refused. Commentary templates may only use
words from a closed list per outcome (`ai/validator.js`).

**6. A scorer enters a wrong ball ten overs ago. What happens?**
A correction is a new event with its own `seq`. `shared/corrections.js` replays the run, working
out strike and over numbers again, and refuses a change that makes a later entry impossible.
Predictions are rescored (`resettle`) and clients refetch the match. The log is never edited.

**7. Why won't your leaderboard drift?**
Totals are recalculated from the picks, never incremented, inside the scoring transaction under one
advisory lock (`core/totals.js`). `npm run leaderboard:verify` compares them with a fresh count.

**8. A worker dies halfway through a job. What then?**
`core/jobs.js`: claims use `SKIP LOCKED`; an abandoned job is claimed again after two minutes; only
the latest claim can finish it; one that keeps killing the worker is parked as dead. Delivery is at
least once, so a notification carries a tag that replaces its duplicate.

**9. Why is a demoted or banned user locked out at once, if tokens last two hours?**
The token only names a session. Every request looks the session and user up (`core/sessions.js`,
cached for seconds), and changes are announced to all instances. Refresh tokens rotate, and reusing
an old one ends the session.

**10. What breaks first at 100,000 fans?**
Socket writes: half the CPU at 5,000 fans is exactly that. Measured, one core holds about 5,000
through a mass reconnect, so roughly 20 `web` instances behind Redis, a CDN for the balls endpoint,
and sharded chat. The numbers, and what was changed because of them, are in `load-test.md`.
