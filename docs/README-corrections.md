# README corrections to make when asked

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
