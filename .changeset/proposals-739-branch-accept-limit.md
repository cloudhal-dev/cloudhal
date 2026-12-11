---
"@cloudhal/core-ts": patch
---

Accepting or previewing a run branch takes the whole branch (#739). A body proposal whose `landing` is `run_branch` now applies up to `BRANCH_OPS_MAX` (2,000) chosen operations in one accept or preview, and the per-block view (`proposalBlocks`) no longer reports a group of more than 50 operations as `invalid` for it. `applyBodyOps` takes the cap as an option (`{ maxOps }`, default `MAX_BODY_OPS`). Every other path keeps 50 operations a call: `edit_body`, `PATCH …/body`, and ordinary proposals.
