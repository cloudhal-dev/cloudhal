---
"@cloudhal/core-contracts": minor
"@cloudhal/core-ts": patch
"@cloudhal/mcp-server": minor
"@cloudhal/api": patch
"@cloudhal/cloudflare": patch
"@cloudhal/cli": patch
---

RFC-0058 (#627): a page room tells its people when it files a page proposal. `LiveNotice` gains `proposal_filed {proposalId, by}`, and the `notice` frame gains an optional `proposalId`. Both are additive. When a room files an agent's `patch_draft` as a page proposal, or adds it to the run's branch on the page, the room's next batch carries the notice to everyone in the room, on Node and on workerd. Listeners never hear it, and the agent still gets `downgraded_to_proposal` in its reply. `@cloudhal/mcp-server/live-room` exports `roomFrames`, the batch's frames from the room's writes, which both runtimes now send, and `proposalFrames`. Studio's page editor asks for the page's proposals again as soon as the notice arrives. Its poll is now a 60 s fallback instead of 20 s.
