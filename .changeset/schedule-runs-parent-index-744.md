---
"@cloudhal/storage": minor
"@cloudhal/schedules": patch
---

Child-run reads search an index instead of every run of the site (#744). Migration `0045_schedule_runs_parent` adds `schedule_runs_parent`, a partial index on `schedule_runs (site_id, parent_run_id) WHERE parent_run_id IS NOT NULL`, on SQLite, D1 and Durable Object SQLite. `SqlSessionRuns`' run-tree reads (Stop's `tree`, a review's `descendants` and `roots`) now join the tree's queue first, so each level is one search of that index (or of the primary key, walking up), with or without SQLite statistics. Their SQL moves to `src/sql/run-tree-sql.ts`, and the session-run suite checks their query plans on better-sqlite3 and D1.
