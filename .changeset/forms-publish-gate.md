---
"@cloudhal/core-ts": minor
"@cloudhal/agent-runtime": minor
"@cloudhal/mcp-server": minor
"@cloudhal/api": minor
---

Reader forms need a person (RFC-0053 §6, kept by RFC-0057 §6):

- **A new scope, `forms:write`.** Adding or changing a Form, or any text, field or purpose under it, needs it. Editors and up hold it. Agent keys hold it only when a person grants it; no mode includes it by default.
- **`formSignature`.** It covers a Form and everything it holds, as written. `surfaceForms`, `nodeForms` and `changedForms` are in `@cloudhal/core-ts/surfaces`.
- **Writers without the scope.** The page, entry and site writers refuse an added or changed Form (`missing_scope`, 403) when they are reached through `withoutFormWrites(store)`. The MCP server and the REST API use that view for any caller without `forms:write`. Carry-over writers are covered too. A Form removed asks nobody for anything.
- **Publishing.** A publish that adds or changes a Form waits for a person in every mode, `bypass` included. `pending_changes` says so in advance: `auto`'s new check code is `forms`, named before `structure`.
- **Approving.** The person who approves such a publish or release needs `forms:write`, and so does a person publishing it through REST. A release carrying a Form is never scheduled by `auto` mode or by a local `bypass` agent alone.
- **Helpers.** `pendingFormChanges` and `snapshotFormChanges` list the changes.
