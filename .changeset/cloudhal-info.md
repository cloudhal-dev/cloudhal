---
"@cloudhal/cli": minor
---

New `cloudhal info [--json]` (RFC-0049): the starter release a project came from (its `cloudhal.ownership.json`, or else the best-matching release, labelled inferred), this CLI's version, the project's files by zone (user, platform, merged, generated, data), every edited platform file with the hook to use instead, and the theme's block types. Offline; `.cloudhal/` is counted, never read. `--json` prints a stable shape with fixed keys and sorted arrays, documented in `packages/cli/src/commands/info.ts`. The CLI now ships a starter index of every released blog starter's files, zones, hooks and content hashes.
