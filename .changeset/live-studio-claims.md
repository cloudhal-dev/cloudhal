---
"@cloudhal/api": minor
---

RFC-0058 phase B6: Studio steers claims, runs and the work board.

- `POST /api/sites/:siteId/live/:kind/:nodeId/work/:workItemId` (`{state?, order?}`: reorder or cancel a work item, as `update_work`) and `…/work/:workItemId/take` (take a planned item as the person's own soft claim, as `claim_work {workItemId}`), for signed-in people at `coordination`, `content:write`. The controls' shared checks move to `live/control.ts`.
- A room or lobby join answers the site's level as `live`, so Studio shows phase B's controls only at `coordination`.
- The approvals list carries `cannotDecide` (the 403 `cannot_decide` code, e.g. `own_run`) on pending requests the caller may not approve.
