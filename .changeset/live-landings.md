---
"@cloudhal/core-contracts": minor
"@cloudhal/core-ts": minor
"@cloudhal/storage": minor
"@cloudhal/mcp-server": minor
"@cloudhal/api": minor
"@cloudhal/cloudflare": minor
---

RFC-0058 phase B4b: landings, preemption and fairness in live rooms.

- `@cloudhal/core-contracts`: a closed `LiveNotice` variant `save_refused {seqs, dropped}` (a checkpoint could not save an agent's ops; `dropped` when the replay left them out), also on the `notice` frame.
- `@cloudhal/storage`: migration `0039_live_landings`: `body_proposals.run_id` and `landing` (with an index on a run's open proposals), `live_settings.max_agents`.
- `@cloudhal/core-ts`: `LandingDesk` (admission against `live.maxAgents`, the token buckets, the run tally, `landWrite` and `routeOf`), `FairQueue` (people's jobs before agents'), `RunTally`, `sectionChanges`/`pageChangeOf`, `Buckets.retain`, the coordination op `preempt` (people only) and `Coordination.tell`. `BodyProposals.land` files a proposal or appends to the run's branch (one open proposal per run per body, appended by CAS, up to 2,000 operations); proposals carry `runId` and `landing`. `LiveSettings.maxAgents` (default 50, 1–1,000) and `LiveSettingsStore.update`. §11a gate 5's harness `runLandings`.
- `@cloudhal/mcp-server`: a room write a person is in the way of lands as a proposal or the run's branch (`edit_body`), or is refused `conflict` with the reason (`patch_draft`, `update_entry`: no proposals before phase C). Over budget answers `slow_down` and goes on; one agent past `live.maxAgents` on a node is refused `too_many_agents`. Every reply of a tool on a node may carry `notices` (the agent's waiting ones, through the touch); a checkpoint that could not save an agent's ops tells it `save_refused`. `LiveRooms.touch` may answer `{notices}`.
- `@cloudhal/api`: a person's PUT or PATCH of an entry or page preempts agents' claims over the blocks it changed; `live.maxAgents` on the live settings route (Owner only); RFC-0058 §6's publish rule: a pending `publish` request that carries a run's work (its audit rows with a `run_id` on the nodes the publish changes, or its accepted proposals, since the live snapshot) is not approved by the person who started that run (403 `cannot_decide`, `details.code: "own_run"`; they may deny it). Accepting a run's proposals is unchanged.
- `@cloudhal/cloudflare`: `WorkspaceRoom` answers a touch with the agent's waiting notices, tells agents about refused checkpoints, and `writeRoom` accepts `proposed` answers.
