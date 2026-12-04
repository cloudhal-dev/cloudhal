---
"@cloudhal/cli": minor
---

New `cloudhal doctor [--json] [--fix]` (RFC-0049 §6) checks a site project against the release it came from, offline, with stable codes: `manifest_missing`, `platform_edited` (names the hook to use instead), `platform_mixed`, `agent_files_stale`, `toolchain_skew`, `cli_behind` and `skills_dir`. Only `toolchain_skew` is an error (exit 1): an installed `astro`, `@astrojs/cloudflare`, `@cloudflare/vite-plugin`, `wrangler` or `@cloudhal/*` outside a `peerDependencies` range another of them declares. `--fix` writes only a missing `cloudhal.ownership.json` (for the best-matching release), the coding-agent skills, the AGENTS.md block, the CLAUDE.md line, a missing `src/styles/site.css`, and the `site.css` import at the end of an unedited `global.css` (an edited one is left alone and the line to add is printed). `--json`'s shape is documented in `packages/cli/src/commands/doctor.ts`.

**Behaviour change:** `cloudhal deploy` now runs `doctor` first and prints its findings, and **stops when it finds `toolchain_skew`**; every other finding is a warning. `--no-doctor` skips the check. With `--release` nothing is built, so it only prints the findings and never stops.

The `deploy --release` theme check refuses exactly what it refused before, with a clearer message: a changed file that is an older release's copy names that release and suggests `cloudhal deploy`, and an edited platform file names its hook. The managed AGENTS.md block and both coding-agent skills now verify with `npx cloudhal doctor` instead of `npx cloudhal info`; `cloudhal doctor --fix` refreshes existing projects.
