---
"@cloudhal/mcp-server": minor
---

New read-only MCP tool `pending_changes` (`site:read`, #279): before `publish`, an agent sees what publishing the current state would change against the live version, without snapshot ids. It returns the counts, the same lines the person is asked to approve, every node (up to 200) with the top-level fields that changed (any node kind; publish bookkeeping left out), and `approval`: whether the caller's `publish` would go live at once, wait for a person (with the reason, and in `auto` mode the rule that stopped it) or be refused. It runs the same gate as `publish` (the policy's decision, the own-only rule, `auto` mode's low-risk check), now shared in `publish-gate.ts`. `diff_node` now compares fields as canonical JSON, so key order no longer reads as a change.
