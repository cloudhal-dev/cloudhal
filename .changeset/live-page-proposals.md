---
"@cloudhal/storage": minor
"@cloudhal/core-ts": minor
"@cloudhal/mcp-server": minor
"@cloudhal/api": minor
---

RFC-0058 phase C3: page proposals. A live room no longer refuses an agent's `patch_draft` because a person is in the way: it files the write as a page proposal (or the run's branch on the page) for a person to accept per component.

- `@cloudhal/storage`: migration `0040_page_proposals` (the writes, each with the `rev` and shape of the draft it was planned against; actor, run, landing `proposal`/`run_branch`, status `open`/`accepted`/`partial`/`rejected`, the decision; an index on a run's open branch on a page). Deleting a site deletes its rows.
- `@cloudhal/core-ts`: `SiteGraphStore.pageProposals` (`PageProposals`: `land`, `get`, `list`, `preview`, `accept`, `reject`). A run's writes on a page gather into one branch (appended by CAS, up to 2,000 operations), each write filed once by its id. A component is one surface component (`c:<sectionId>/<componentId>`), a section as a whole (`s:<sectionId>`, and everything inside a section the proposal adds) or the page's `p:title`/`p:seo`/`p:sections` (`componentsOf`). Accepting rebases the chosen components' ops by id onto the page as it is now (C2's `rebaseOps`, which gains `skip` and reports the `failed` ops), runs `patchPage` and the page writer's checks, CAS on `rev`, writes the decision in the same batch anchored on the page's new hash, and snapshots; components that no longer apply are reported as `stale` (`partial`), and only when none applies is the accept refused. `routeOf` holds back field writes only. `namesIn` moved here from the MCP server (`@cloudhal/core-ts/surfaces`). Conformance suite on sqlite, D1 and Durable Object SQLite.
- `@cloudhal/mcp-server`: in a live room, a `patch_draft` a person is in the way of answers `{proposal: {id, status}}` with the `downgraded_to_proposal` notice (its output schema gains `proposal`; `page`, `snapshot` and `repairs` are no longer required); a field write is still refused, now saying only fields take no proposals.
- `@cloudhal/api`: `/api/sites/:siteId/page-proposals` (list, get, preview and accept with optional component ids, reject; deciding needs `content:write`, a Form change `forms:write`), in `ROUTE_SCOPES` and the playground. RFC-0058 §6's publish rule (`own_run`) also counts a run's accepted or partly accepted page proposals.
