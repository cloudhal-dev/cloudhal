# ADR-0049: Project file ownership: CLI-owned zones keyed by release, a one-field-deep manifest, a managed AGENTS.md block, `info`/`doctor`/dependency-only `upgrade`, one stability promise
- Status: Accepted
- Date: 2026-12-04. Halil accepted RFC-0049 on 2026-12-04 with every recommended answer. The decision lands with rollout phase A.
- Related:
  - RFC-0049; #396, where this is Gap 3.
  - RFC-0017 §5 / ADR-0031: agents write data; the `theme-block` skill.
  - RFC-0018 §3 and 18b.
  - RFC-0015 / ADR-0030: the block slot.
  - RFC-0046 §11b: `theme-check`.
- Sources:
  - [shadcn/ui changelog](https://ui.shadcn.com/docs/changelog)
  - [`components.json` schema](https://ui.shadcn.com/schema.json)
  - [shadcn skill](https://github.com/shadcn-ui/ui/tree/main/skills/shadcn)
  - Next.js and Turborepo managed AGENTS.md blocks

## Context
A site project is a one-time copy of a starter. Nothing in the project says which files belong to the owner, which belong to the platform, or which tools rewrite. Nothing records the release it was copied from either: `@cloudhal/starter-blog` is `0.0.1`. As a result:
- coding agents patch platform files such as `src/pages/[...path].astro` and `Base.astro`;
- no tool can tell an edited file from an older release's unedited one;
- our docs make five stability promises that disagree;
- the documented upgrade leaves `astro`, `@astrojs/cloudflare` and `wrangler` behind.

## Decision
1. **Five zones, decided by the CLI.** The zones are `user`, `platform`, `merged`, `generated` and `data`.
   - `platform` lists only the exact paths a released starter ships. Any other path is `user`, so files an owner adds never count as edited platform files.
   - `global.css` and `tokens.css` are platform.
   - The owner's CSS goes in a new, starter-stored `src/styles/site.css`, which `global.css` imports last.
   - `.cloudhal/` is data and is never handled as code.
2. **`cloudhal.ownership.json`.** A new root contract (`ownership-manifest.schema.json`) records only `starter {name, version, source?}`. The version is the `@cloudhal/cli` version that ran `init`. The manifest holds no zones, globs or hashes.
3. **A starter index in the CLI** (`project-guide/starter-index.json`, CLI data rather than a contract). For every file of every released starter it holds:
   - the zone;
   - the hook to use instead of an edit;
   - the LF-normalised SHA-256 of each released content.

   The release `version-script` updates it in the "version packages" commit. It is backfilled once from the release tags.
4. **A managed AGENTS.md block** between `<!-- BEGIN:cloudhal-agent-rules v=1 -->` and `<!-- END:cloudhal-agent-rules -->`.
   - It is rendered only from CLI data and found with `indexOf`.
   - Two BEGIN markers are an error, and nothing is written.
   - CLAUDE.md gets one line, `@AGENTS.md`.
   - Two coding-agent skills, `cloudhal-theme-block` and `cloudhal-site-upgrade`, are copied into `.agents/skills/` and `.claude/skills/`. They use only the six fields plus `cloudhal.*` metadata.
5. **`cloudhal info`** prints the project's release, zones, hooks and block types.
6. **`cloudhal doctor`** reports stable codes:
   - `manifest_missing`, `platform_edited`, `platform_mixed`, `agent_files_stale`, `toolchain_skew`, `cli_behind`, `skills_dir`;
   - only `toolchain_skew` is an error, and it is derived from installed `peerDependencies`;
   - `--fix` writes only generated files, the tool-owned parts of merged files, a missing `site.css`, and the `site.css` import into an unedited `global.css`.
   - `cloudhal deploy` runs `doctor` first and stops only on `toolchain_skew`. `--no-doctor` skips it.
7. **`cloudhal upgrade`.**
   - It sets only the platform dependency set in `package.json`, keeping every other entry and field. `@cloudhal/*` is pinned exactly, plus `astro`, `@astrojs/cloudflare`, `wrangler`, Tailwind and `better-sqlite3`.
   - It refreshes the manifest, the managed block and the skills.
   - It prints the install command instead of running it.
   - `--to` re-runs the target CLI. A downgrade needs `--allow-downgrade`.
   - It never writes platform files. Updating them, and any 3-way merge, is decided in Gap 1's RFC.
8. **One stability promise** lives in `docs/start/upgrading.md`. The READMEs, `installation.md`, `deploy-button.md` and RFC-0018 §3 point to it.
9. **`theme-check` refuses exactly what it refuses today.** Only its message changes: it names the matching older release, or the hook for an edited file.

## Alternatives considered

| Alternative | Pros | Cons | Why not |
|---|---|---|---|
| `upgrade --files` now (swap the unedited platform set) | Old copies get fixes | Platform files import user files, so new platform files on old user files is an untested build | Gap 1 shrinks the zone first |
| Zones as globs in the manifest | Visible, editable | Stale globs, a matcher, specificity rules, eject by another name | The index is keyed by release |
| Keys in `cloudhal.json` | One file | No schema; `--release` classifies keys | A separate root contract |
| shadcn's model (settings only, diff against latest) | Simple | Cannot tell edited from old | We record the release and ship hashes |
| Symlink `.claude/skills` → `.agents/skills` | One copy | Breaks on Windows and zip downloads | Copies, compared by `doctor` |

## Consequences
- **Positive:**
  - Agents in a site repo know what is theirs and which hook replaces a platform edit.
  - Any project, old or new, can be checked offline.
  - Upgrades move the whole toolchain together.
  - One stability promise.
- **Negative:**
  - The CLI carries an index that grows with each release.
  - Two copies of each skill.
  - `deploy` gains a pre-check, a minor-release behaviour change.
- **Risks:**
  - A wrong zone classification misleads agents. Mitigation: a test requires every starter file to be in exactly one zone.
  - A missed index update makes the current release look edited. Mitigation: the index is updated in the `version-script` itself.
