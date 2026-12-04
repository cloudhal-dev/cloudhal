---
"@cloudhal/cli": minor
---

Block names (RFC-0051 §2, ADR-0052).

- `cloudhal deploy` (before anything is provisioned, and in the build) and `cloudhal dev` (before Astro starts) refuse a theme block type named `ch-…` (reserved for Cloudhal's built-ins) or named like a built-in, naming `cloudhal blocks rename`. Other commands load the theme and the built-in wins.
- `cloudhal doctor` has a new warning, `block_name_shadows_primitive`: a theme block named like a lowercased surface primitive (`card` beside `Card`). It never stops a deploy; `callout`, `button`, `embed` and `faq` are exempt. It is in `doctor --json`.
- New command `cloudhal blocks rename <from> <to> [--dry-run] [--remote] [--admin-url <url>]`: moves stored drafts from one theme block type to another, on the local site or on the deployment with the deployment token. `<to>` must be declared by the theme (deploy it first for `--remote`); built-in, primitive and `ch-` targets are refused. It prints counts per kind, the nodes it skipped and the lines it left as written, and the snapshot it took; nothing is published. It exits 1 when something was skipped or left.
- The blog starter's README describes the name rules and the rename.
