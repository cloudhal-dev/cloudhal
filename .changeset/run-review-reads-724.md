---
"@cloudhal/core-ts": minor
"@cloudhal/schedules": minor
"@cloudhal/api": minor
---

A run's branches can be read for review (RFC-0058 E7, #724). `BodyProposals.list` and `PageProposals.list` take `runId` (a run, or a run and its child runs) and list those runs' open proposals on the partial run indexes; `SqlSessionRuns.descendants` reads a run and the runs nested under it (4 levels, 200 runs, `truncated` past that); `proposalBlocks` reads a body proposal per block, each block's markdown now and after its operations or why they no longer apply. Over REST, `GET …/proposals?runId=` and `GET …/page-proposals?runId=` include the run's child runs and name them in `runs`, and `GET …/proposals/:proposalId/blocks` serves the per-block read (`content:read`).
