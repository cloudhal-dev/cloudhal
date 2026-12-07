---
"@cloudhal/core-contracts": minor
"@cloudhal/core-ts": patch
---

RFC-0058 phase B1: the contracts claims, work items, digests and notices travel in. Nothing acts on them yet.
- **Shared definitions.** `LiveClaim` (`clm_` id, the actor, an optional `wki_` work item, a `scope` of 1–50 `LiveLocator`s, an `intent` of at most 280 characters, `soft` or `exclusive`, `expiresAt`, and a `fence` of the `rev` and block hashes) and `LiveWorkItem` (`wki_` id, optional `parentId`, `scope`, `intent`, `state` `planned | active | done | abandoned`, `claimId` while active, `createdBy`, `order`), as RFC-0058 §1 writes them. `LiveNotice` is what MCP replies on a live node will carry in `notices[]`: one variant per closed `code` (`preempted`, `claim_granted`, `slow_down`, `downgraded_to_proposal`, `run_stopped`, `claim_expired`), each with only its own fields, and server-written codes only (`LiveDowngradeReason`), never prose.
- **Frames.** Clients may send `claim {scope, intent, mode, ttlSec ≤ 900}`, `release {claimId}`, `takeover {claimId}` and `stop {runId}`. Rooms send `claimDelta` and `workDelta` (`{seq, upsert[], remove[]}`), `digest {seq, changedBlocks, presenceCounts}` and `rejected {seq, code, issues[]}`. `welcome` gains optional `claims[]` and `workItems[]`, and the `notice` frame gains `LiveNotice`'s optional fields (`claimId`, `blocks`, `by`, `reason`, `holders`, `runId`), so a notice wrapped in a frame's envelope is a notice frame. Its `code` stays open for the room's own codes.
- **`@cloudhal/core-ts/live`.** `parseClientFrame` reads the four new client frames (`LiveClaimClientFrame`; `LiveClientFrame` is now both phases). `PresenceRoom.receive` answers them with the new problem `not_yet`.
