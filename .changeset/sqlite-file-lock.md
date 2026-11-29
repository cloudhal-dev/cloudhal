---
"@cloudhal/storage": patch
"@cloudhal/api": patch
---

`cloudhal studio` on Node no longer fails a sign-up (422 "Failed to create user: database is locked") when the store writes during it (#342). Better Auth and the store hold two connections to the project's `data.db`. A Better Auth transaction spans awaits (a sign-up reads, hashes the password, then writes), and a store write in between made its snapshot stale, or, once it had written, had to wait for SQLite's lock with the event loop blocked. Each SQLite file now has one in-process lock (`sqliteFileLock`, `@cloudhal/storage/sqlite`): Better Auth's transactions hold it from `BEGIN IMMEDIATE` to `COMMIT`, the store's driver takes it for each statement, and it is re-entrant inside a transaction. Both connections set a 5 s busy timeout for writers in other processes. Cloudflare and the workerd self-host image (D1) are not affected.
