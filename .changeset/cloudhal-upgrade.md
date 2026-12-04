---
"@cloudhal/cli": minor
---

New `cloudhal upgrade [--to <version|latest>] [--dry-run] [--allow-downgrade]` (RFC-0049 §6) moves a site project to this CLI's release. In `package.json` it sets only the platform set: every `@cloudhal/*` pinned exactly, plus `astro`, `@astrojs/cloudflare`, `wrangler`, `tailwindcss`, `@tailwindcss/vite` and `better-sqlite3`, at the versions this CLI's own starter uses. Each package stays in the map it is already in (`dependencies`, `devDependencies` or `optionalDependencies`), a missing one goes into `dependencies`, and every other dependency, script and field is kept in its order, with the file's own indentation and line endings. It then updates `starter.version` in `cloudhal.ownership.json` (writing the manifest when it is missing), the AGENTS.md block, the CLAUDE.md line and both copies of the coding-agent skills. It never writes a platform file and never runs an install: it prints the install command for the project's package manager, then `npx cloudhal doctor`.

- `--dry-run` prints the dependency changes and the files that would change, and writes nothing.
- `--to` takes only an exact version or `latest` and re-runs as `npx @cloudhal/cli@<version> upgrade` with the other flags.
- A target older than the project's `starter.version` is refused unless `--allow-downgrade` is passed.

The `cloudhal-site-upgrade` skill now runs `info --json`, `upgrade --to <target> --dry-run`, then (on the owner's approval) `upgrade`, the printed install command and `doctor`; a CLI from before `upgrade` uses `npx @cloudhal/cli@latest upgrade`. The AGENTS.md block's stability line now says "To upgrade, run `npx @cloudhal/cli@latest upgrade`", so `cloudhal doctor` reports `agent_files_stale` until `cloudhal upgrade` or `cloudhal doctor --fix` refreshes the block.
