---
"@cloudhal/api": minor
"@cloudhal/core-ts": minor
"@cloudhal/schedules": minor
---

Runs to review (RFC-0058 E10, #727). `GET /api/sites/:siteId/proposals/runs` (`content:read`) lists the runs whose open proposals, body or page, wait for a person, each child run grouped under the run whose review covers it, newest first, with its label, kind and state where the run store knows them, the agent of its newest proposal, and how many proposals, runs and articles or pages; paged by `limit` (at most 50) and `cursor`, with `total` and `truncated`. The answer carries the site's live `level` and lists nothing below `coordination`. Bounded at every step: core-ts's `openRunRows` reads at most 1,000 open run-filed proposals of each kind on the partial run indexes, and schedules' `SqlSessionRuns.roots` finds the run whose review covers each run by walking up `parent_run_id` by primary key, 4 levels at most.
