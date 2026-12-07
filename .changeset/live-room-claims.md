---
"@cloudhal/core-ts": minor
"@cloudhal/schedules": minor
"@cloudhal/mcp-server": minor
"@cloudhal/api": minor
"@cloudhal/cloudflare": minor
---

RFC-0058 phase B3: rooms hold claims and planned work.

- `@cloudhal/core-ts`: the site `live` level gains `coordination` (after `presence`). `Coordination` joins a room's `ClaimBook` and `WorkPlan` with Stop, Take over and where notices go (people's sockets, or agents' mailboxes returned with their next call), and saves and restores them; `parseCoordRequest` checks the room API's requests; `applyInRoom`, `receiveInRoom` and `stopInRoom` join it to a `PresenceRoom` (which gains `actorOf`). A signed actor may carry a person's `role` (never an agent's: `roleOfActor`; agents' rights come from their mode) and whether the site is at `coordination`.
- `@cloudhal/schedules`: `SqlSessionRuns.tree` (a run and its descendants, ≤ 500) and `stop` (marks session runs `killed` with `run_stopped`).
- `@cloudhal/mcp-server`: new tools `claim_work`, `renew_claim`, `release_claim`, `takeover_claim`, `plan_work`, `update_work` and `stop_run`; node tools take an optional `claimId`; `get_activity` at `coordination` lists claims (intents, queue lengths) in `free.claimed`, the work board and the caller's notices. A call of a stopped session run answers `run_stopped`; below `coordination` the new tools answer `coordination_off`. `LiveRooms` gains optional `coord` and `stop`; `stopRun` and `callerRole` are exported for REST.
- `@cloudhal/api`: `POST /api/sites/:siteId/live/runs/:runId/stop` and `POST /api/sites/:siteId/live/:kind/:nodeId/claims/:claimId/takeover` for people; Node's in-process rooms keep claims and work items in memory (a restart forgets them) and answer people's claim frames.
- `@cloudhal/cloudflare`: `WorkspaceRoom` keeps its coordination in its storage (restored after eviction), answers `POST /coord` and people's claim frames, sends claim and work deltas and notices, and expires claims on the alarm; `durableLiveRooms` implements `coord` and `stop` (through the lobby).
