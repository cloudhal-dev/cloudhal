# RFC-0049: Project file ownership and upgrades

- Status: Accepted (2026-12-04, by Halil), with every open question's recommended answer; see "Decisions (2026-12-04)". ADR-0049 records the decision.
- Author: Halil (Madraka), drafted with Claude · Date: 2026-12-04
- Related:
  - **#396** sets out three gaps; this RFC covers Gap 3. Gap 1 (moving platform code into packages) and Gap 2 (the catalog contract) get their own RFCs. This one does not depend on either.
  - **RFC-0017 §5, rollout 7d,** promised the `theme-block` skill; this RFC ships it.
  - **ADR-0031:** agents write data, and theme code lives in the repo.
  - **RFC-0018 §3, line 124,** is one of the stability promises §5 replaces.
  - **RFC-0015 and ADR-0030** define the block slot.
  - **RFC-0046 §11b** covers `deploy --release` and `theme-check.ts`.
- Code read (`origin/main` at `884527e6`):
  - CLI:
    - `packages/cli/src/commands/init.ts`
    - `packages/create-cloudhal/bin/create-cloudhal.ts`
    - `packages/cli/src/starter-files.ts`
    - `packages/cli/src/config.ts`
    - `packages/cli/src/config-build-keys.ts`
    - `packages/cli/src/commands/mcp.ts`
    - `packages/cli/src/commands/deploy/release/theme-check.ts`
    - `packages/cli/src/cli/help.ts`
    - `packages/cli/test/old-theme-compat.test.ts`
  - Starter and template: `scripts/template-plan.ts`, `starters/blog/**`.
  - Contracts: `packages/core-contracts/schemas/{skill-manifest,release-manifest,project}.schema.json`.
- Prior art (checked 2026-12-04):
  - shadcn/ui: its [changelog](https://ui.shadcn.com/docs/changelog), the [`components.json` schema](https://ui.shadcn.com/schema.json) and the [shadcn skill](https://github.com/shadcn-ui/ui/tree/main/skills/shadcn);
  - the managed AGENTS.md blocks that Next.js (`nextjs-agent-rules`) and Turborepo write;
  - Copier and cruft, which update a project from its template with a 3-way merge.

"Project" here means the folder `cloudhal init` creates. It is not the `Project` contract node (`project.schema.json`), which is the graph's owner boundary.

## Summary

A Cloudhal site project is a copy of a starter, and nothing in it says which files the owner owns, which belong to the platform, and which tools rewrite. So owners' coding agents edit platform files, and updates later seem to break their sites. This RFC adds:
- a tiny manifest that records which release a project was copied from;
- a hash index of every released starter, shipped in the CLI;
- a managed AGENTS.md block and two coding-agent skills;
- `cloudhal info`, `doctor` and a dependency-only `upgrade`;
- one stability promise.

## Motivation

A user built a site with a coding agent and reported that our updates seemed to break it. On that site, the agent had used the official block slot correctly. It had also patched `src/pages/[...path].astro` and `src/layouts/Base.astro`, because nothing told it that those are platform plumbing, or which hook to use instead. No 0.8–0.12 release touched those two files, so nothing has broken yet. But the project carries no boundary:

- **No agent instructions.** `create-cloudhal.ts:29` calls `init()`. `init` copies the starter (`init.ts:98`), seeds `.cloudhal/` (`:129`) and writes `package.json`, `pnpm-workspace.yaml` and `cloudhal.json` (`:105-138`). It writes no AGENTS.md, no CLAUDE.md and no skills. The `theme-block` skill was never shipped.
- **No record of the release a project came from.** `@cloudhal/starter-blog` is version `0.0.1`, and `init` keeps that. So no tool can tell an edited platform file from an unedited file of an older release. `theme-check.ts` compares only against the *current* starter.
- **Five stability promises that disagree:**
  - `README.md:7`: breaking changes until 1.0.
  - `starters/blog/README.md:52-53`: updating never requires editing your theme.
  - `packages/astro-renderer/README.md:31-32`: deprecated fallbacks.
  - `docs/guides/deploy-button.md:54`: a minor version may break.
  - RFC-0018:124: an `engine` major.
  - `CONTRIBUTING.md:50` adds the maintainers' rule: in 0.x, `minor` means breaking.
- **An upgrade guide that moves only `@cloudhal/*`** (`docs/start/installation.md:87-95`). `astro`, `@astrojs/cloudflare` and `wrangler` must move with it; for example, `@astrojs/cloudflare` 14.4.9 needs `wrangler` ≥ 4.168.

Agents edit more of these projects every month. Every edited platform file adds to what a later upgrade must reconcile.

## Proposal

### 1. Zones

The CLI decides the zone of every path. The rules live in the hash index (§3), not in the project:

| Zone | Meaning | Paths (blog starter today) |
|---|---|---|
| `user` | The owner's code. Stable slots that releases never write. **Any path a released starter does not ship is `user`.** | `src/blocks.ts`, `src/theme.ts`, `src/settings.ts`, `src/strings.ts`, `src/fonts.ts`, `src/icons.ts`, `src/DESIGN.md`, `src/components/blocks/**`, the theme templates (`src/components/{Archive,Article,Breadcrumbs,EntryList,LatestPosts,NotFound,PostTerms,RelatedPosts,Search}.astro`), `src/styles/fonts.css`, `src/styles/features/{prose,article,search}.css`, the new `src/styles/site.css`, `public/` except `_headers`, `README.md`, `skills/` |
| `platform` | Our code, copied once. It keeps working while unedited; an edited copy is its owner's to merge. Each path names the hook to use instead. | The exact paths a released starter ships under `src/pages/`, `src/layouts/Base.astro`, `src/middleware.ts`, `src/env.d.ts`, `src/components/{MenuPanel,NavLink,NavMenu,SearchDialog}.astro`, `src/styles/global.css` (the import list), `src/styles/font-fallbacks.css`, `src/styles/features/tokens.css` (maps Tailwind to the `--ch-color-*` roles) and every other `features/*.css` that styles package markup, including `blocks.css`, `public/_headers`, `astro.config.mjs`, `tsconfig.json`, `.yarnrc.yml` |
| `merged` | Owner content plus a part that tools own. | `AGENTS.md` (block between markers), `CLAUDE.md` (one line), `package.json` (the platform dependency set), `pnpm-workspace.yaml` (`allowBuilds`, `minimumReleaseAgeExclude`), `.gitignore` (lines the starter ships), `cloudhal.json` (`siteId`, `domains`), `wrangler.jsonc` (deploy rewrites everything but the names in a Deploy-button project) |
| `generated` | Tools write it. | `cloudhal.ownership.json`, `.agents/skills/cloudhal-*/`, `.claude/skills/cloudhal-*/` |
| `data` | Content and local state; never handled as code. | `.cloudhal/` |

The zone list also ignores build output: `node_modules/`, `dist/`, `.astro/` and `.wrangler/`.

Because the platform zone lists exact released paths, a file the owner adds is always `user`. An `src/pages/about.astro` or a `features/mine.css` never counts as an edited platform file. #396's Gap 1 moves most of the platform zone into packages, so the zone shrinks release by release.

### 2. The manifest: `cloudhal.ownership.json`

The manifest records where the project came from. It is committed and validated with precompiled validators.

New root schema: `packages/core-contracts/schemas/ownership-manifest.schema.json`.

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "ownership-manifest.schema.json",
  "title": "OwnershipManifest",
  "description": "Which released starter a site project was copied from (RFC-0049). Zones come from the CLI's starter index for that release.",
  "type": "object",
  "additionalProperties": false,
  "required": ["schemaVersion", "starter"],
  "properties": {
    "schemaVersion": { "type": "integer", "enum": [1] },
    "starter": {
      "type": "object",
      "additionalProperties": false,
      "required": ["name", "version"],
      "properties": {
        "name": { "type": "string", "pattern": "^[a-z][a-z0-9-]{0,63}$" },
        "version": {
          "description": "The @cloudhal/cli version that copied it. Same pattern as release-manifest's CloudhalVersion (a cross-file $ref there is not allowed).",
          "type": "string",
          "pattern": "^(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$"
        },
        "source": {
          "description": "True when copied from a source checkout: the version may not be released.",
          "type": "boolean"
        }
      }
    }
  }
}
```

- **Fixtures:**
  - `fixtures/valid/ownership-manifest/{minimal,source}.json`
  - `fixtures/invalid/ownership-manifest/{extra-key,bad-version,missing-starter}.json`
- **Why the manifest is so small.** It holds no zones, globs or hashes. Those live in the CLI, keyed by `starter.version`. So a manifest never goes stale, and a project made before this RFC is only missing this one file.

### 3. The starter index

The index is `packages/cli/src/project-guide/starter-index.json`. It is CLI data, not a contract, and tests check its shape. For each starter it lists every file of every released version, with that file's zone, its hook, and the SHA-256 of each released content:

```jsonc
{ "schemaVersion": 1, "starters": { "blog": { "files": {
  "src/pages/[...path].astro": { "zone": "platform",
    "hook": "a block type (cloudhal-theme-block) or theme.ts components",
    "sha256": { "<hex>": ["0.11.0", "0.11.1"], "<hex>": ["0.12.0"] } } } } } }
```

- **How hashes are taken.** Over the file's bytes with line endings normalised to LF, the same way `theme-check` already compares files.
- **When it is updated.** `release.yml`'s `version-script` (today `pnpm changeset version`) becomes a root script that runs `changeset version` and then `scripts/starter-index.ts --update`. The index therefore changes inside the "version packages" commit, which is the commit that gets released. Prereleases are left out.
- **Backfill.** The index is filled once from the `@cloudhal/cli@0.1.0`–`0.3.3` tags and the `v0.3.4`… tags, then spot-checked against the npm tarballs.
- **Size.** Most files are identical across releases, so the index stays small: about 65 paths with a few hashes each.

The index answers four questions offline:
- Which zone is this path in?
- Is this platform file an unedited copy?
- Which release does this project best match?
- Which hook replaces an edit?

### 4. AGENTS.md, CLAUDE.md and `site.css`

`init` writes an AGENTS.md. Tools write only between its markers:

```markdown
<!-- BEGIN:cloudhal-agent-rules v=1 -->
# Cloudhal site project
This is an Astro theme for a Cloudhal site. Pages, entries, menus and design are data in the
site graph: change them with the MCP tools (`cloudhal mcp`), never by editing files.
- Yours: <user zone, one line each>
- Platform, do not edit (use instead): <path → hook>
- Shared: <merged zone, with the part a tool owns>
- Never touch: .cloudhal/ (the site's content)
- Skills: .agents/skills/cloudhal-theme-block, .agents/skills/cloudhal-site-upgrade.
  `skills/` (if present) replaces the MCP skills content agents get; it is not for you.
- `deploy --release` deploys the stock theme only; a customized theme deploys with `cloudhal deploy`.
- Before you finish: `npx cloudhal doctor`, then check the page in `npx cloudhal dev`.
- Stability: <the paragraph from §7>
<!-- END:cloudhal-agent-rules -->
```

- **What goes into the block.** It is rendered only from the CLI's index and templates; the project contributes no text to it. The marker carries no CLI version, so the block changes only when its text does.
- **How tools edit it:**
  - The markers are found with `indexOf`.
  - No markers: the block is appended to the end of the file.
  - Two BEGIN markers: this is an error, and nothing is written.
- **`CLAUDE.md`** gets one line, `@AGENTS.md`. Tools add the line to an existing file; they do not replace the file.
- **`src/styles/site.css`** is a new, empty file stored in `starters/blog`. `global.css` imports it last. It is where an owner's CSS goes, so platform stylesheets never need editing.
- **Theme-check.** `theme-check` treats `site.css` like the rest of `src/`, so a non-empty one is a customization: `deploy --release` refuses it, as it does today.

### 5. Skills for coding agents

- **Where they live.** Skills are installed into `.agents/skills/cloudhal-<name>/SKILL.md`, with a copy in `.claude/skills/cloudhal-<name>/`.
- **Format.** They use the six spec fields only. Cloudhal data goes in `metadata`: `cloudhal.schemaVersion`, `cloudhal.audience: "coding-agent"` and `cloudhal.managed: "true"` (hard rule 8).
- **First step.** Each skill starts by running `npx cloudhal info --json`, so its guidance matches the installed version.

The two skills:
- **`cloudhal-theme-block`** (RFC-0017 §5). It covers declaring the type in `blocks.ts` (data only, plain English name, never `ch-`), writing the component, mapping it in `theme.ts` `blocks`, and adding CSS in `site.css`. It verifies the result with `cloudhal dev` and the `list_block_types` and `render_page` MCP tools. It never edits platform files. When the hooks cannot do something, the agent writes a feature request rather than a patch.
- **`cloudhal-site-upgrade`.** It runs `upgrade --dry-run`, shows the owner the plan, and on approval runs `upgrade`, the install command, then `doctor`. It deploys only when the owner asks.

### 6. Commands

Each command is one handler plus one line in `src/cli/help.ts`:

```
cloudhal info [--json]                           starter, release, zones and hooks, theme block types
cloudhal doctor [--json] [--fix]                 check the project against its release
cloudhal upgrade [--to <version>] [--dry-run] [--allow-downgrade]
                                                 move Cloudhal and its toolchain together
```

**`cloudhal doctor`** reports checks with stable codes. It exits with 1 only on errors.

| Code | Level | Check |
|---|---|---|
| `manifest_missing` | warn | No manifest. `--fix` writes one, using the best-matching release in the index. |
| `platform_edited` | warn | A platform file matches no released hash. The message names its hook. |
| `platform_mixed` | info | Unedited platform files come from different releases, for example after a partial manual update. |
| `agent_files_stale` | warn | The managed block or the skills differ from what this CLI renders. `--fix` refreshes them. |
| `toolchain_skew` | error | An installed package violates a `peerDependencies` range of another installed package in the set (`astro`, `@astrojs/cloudflare`, `@cloudflare/vite-plugin`, `wrangler`, `@cloudhal/*`). |
| `cli_behind` | warn | `starter.version` is newer than this CLI, so update the CLI. Platform checks are skipped. |
| `skills_dir` | info | A `skills/` folder replaces the MCP skills, and `deploy --release` refuses it. |

**What `doctor --fix` may write:**
- the generated zone;
- the tool-owned parts of merged files (the AGENTS.md block, the CLAUDE.md line);
- `src/styles/site.css` when it is missing;
- the `site.css` import in `global.css`, but only when `global.css` is an unedited copy. Otherwise it prints the one line to add.

**`cloudhal deploy`** runs `doctor` first and prints its findings.
- It stops only on `toolchain_skew`. `--no-doctor` skips the check.
- With `--release`, nothing is built, so only the warnings are printed.

**`cloudhal upgrade`:**
1. **Pick the target.** The target is this CLI's version. `--to <version|latest>` instead re-runs as `npx @cloudhal/cli@<version> upgrade`. A target older than `starter.version` is refused unless `--allow-downgrade` is passed.
2. **Merge the dependency set into `package.json`.** It uses a new `mergeDependencySet`, which sets only the platform set (`@cloudhal/*` pinned exactly as `init` does, `astro`, `@astrojs/cloudflare`, `wrangler`, `tailwindcss`, `@tailwindcss/vite`, `better-sqlite3`). Each package stays in the map where it already appears; a missing one goes into `dependencies`. Every other entry and field is kept. `scripts/template-plan.ts`'s `templatePackageJson` is not reused: it replaces whole maps and renames `build`.
3. **Refresh the rest.** It updates `starter.version`, the managed block and the skills.
4. **Print the install command** for the detected package manager, followed by `doctor`. It never runs the install.

`--dry-run` prints steps 2–3 and writes nothing.

`upgrade` never writes platform files. For most releases that is enough, because platform files keep working unedited (§7). The platform files themselves are updated by Gap 1's RFC: once the platform zone has moved into packages, `npm update` delivers it, and only a few files remain to be swapped.

### 7. One stability promise

A new page, `docs/start/upgrading.md`, registered in `apps/docs`:

> Cloudhal is 0.x. Across 0.x releases:
> - The **files you own** keep working: `src/blocks.ts`, `src/settings.ts`, `src/strings.ts`, the exports of `src/theme.ts`, and every `@cloudhal/*` export a released starter imports. A change that would break them ships with a deprecated fallback. CI builds frozen copies of earlier starters against every release.
> - **Platform files** keep working unedited. If you edit one, merging later changes into it is yours; `cloudhal doctor` lists them, with the hook to use instead.
> - **Shared and generated files** are refreshed by tools, only in their tool-owned parts.
> - **Anything else** may change in a minor release, with a changelog entry: CLI flags, `cloudhal.json` keys, MCP tools.
>
> To upgrade, run `npx @cloudhal/cli@latest upgrade`. It moves `astro`, `@astrojs/cloudflare` and `wrangler` together with `@cloudhal/*`.

Other docs then point to this page:
- `README.md:7`, `starters/blog/README.md:52-53`, `docs/guides/deploy-button.md:54` and `docs/start/installation.md:87-95`. The installation page's upgrade steps become `cloudhal upgrade`.
- `packages/astro-renderer/README.md:31-32` keeps its heading, which `structured-data.md:131` links to, and its maintainer rule.
- RFC-0018 §3 gets a note.
- `CONTRIBUTING.md:50` (in 0.x, `minor` = breaking) is unchanged. The page's "may change in a minor release" follows from it.

### Invariants

1. No command writes a platform file, except `doctor --fix` adding the one `site.css` import to an unedited `global.css`.
2. No command writes outside the tool-owned parts of merged files.
3. Nothing here reads or writes `.cloudhal/` or the site graph.
4. `info` and `doctor` are offline. `upgrade --to` needs the network to run another CLI version.
5. A project without a manifest gets warnings from `deploy`, but never a refusal, unless it has a `toolchain_skew`.

## Alternatives considered

| Option | Pros | Cons | Why not |
|---|---|---|---|
| Ship `upgrade --files` now: swap the whole unedited platform set | Old copies get platform fixes | Platform files import user files (`[...path].astro:73-86` imports `blocks.ts`, `fonts.ts`, `theme.ts` and the templates), so new platform files combined with old user files form a build nobody tests; it needs install-before-build ordering and a rollback | Gap 1 shrinks the platform zone first, so this machinery would mostly be thrown away |
| Zones as globs in the manifest | The owner can see and change them | Globs go stale; they need a matcher and specificity rules; owner edits re-create eject | The index is keyed by release; the manifest records only the version |
| Ownership keys in `cloudhal.json` | One file | It is runtime config that `deploy` and `--release` classify key by key (`config-build-keys.ts`), and it has no JSON Schema | A separate root contract |
| `.cloudhal/ownership.json` | Hidden | `.cloudhal/` is gitignored content data (`starters/blog/.gitignore:3`) | It would never be committed |
| shadcn model: settings only, diff against the latest | Simple | Cannot tell edited files from old, unedited ones; shadcn leaves the merge to the agent | We record the release and ship hashes |
| 3-way merge as Copier and cruft do | Edits survive upstream changes | Needs each old release's contents, and `.astro` conflicts need a person | Revisit after Gap 1 (open question 1) |
| `.claude/skills` as a symlink to `.agents/skills`, as this repo does | One copy | Symlinks break on Windows checkouts and in zip downloads | Copies; `doctor` compares them |
| `eject` (RFC-0018 18b) | An official way to own a platform file | Re-creates the gap #396 closes | Out of scope; Gap 1 adds hooks instead |

## Compatibility & migration

- **Contracts.** There is one new root schema with its fixtures, generated with `pnpm gen`. No graph contract changes, and no existing `schemaVersion` moves.
- **Existing projects** change only when the owner runs `doctor --fix` or `upgrade`. Then they get the manifest (best-matching release), AGENTS.md, CLAUDE.md, the skills and `site.css` (§6).
- **Template.** The template sync runs `npx @cloudhal/cli@<version> doctor --fix` in the template checkout, so its generated files come from that exact published version. `KNOWN_STARTER_ENTRIES` (`template-plan.ts:29`) needs no new entries, because `site.css` lives under the mirrored `src/`. Copies made from the template get the files with `doctor --fix`.
- **`theme-check` (RFC-0046 §11b).** Its semantics do not change: any difference from the current starter still refuses `--release`, and `--discard-local-theme` is unchanged. The message is the only change. A file that matches an older release says so and suggests `cloudhal deploy`, while an edited file names its hook.
- **Frozen fixtures** (`old-theme-compat.test.ts`: v0.3.10, 0.4.0, 0.5.0, 0.8.0) gain `doctor --json` assertions. They mix old `src/` with today's root files, so the expected result is `platform_mixed` and no errors.
- **Self-host and Docker.** Unaffected: the image installs the signed release bundle (`deploy/docker/install.mjs`) and has no project folder.
- **Rollout.** The implementation adds changesets for `@cloudhal/cli` and `create-cloudhal`. `deploy` stopping on `toolchain_skew` is a behaviour change, so it is `minor`.

| Phase | Work | Acceptance |
|---|---|---|
| A | Schema and fixtures, the starter index with backfill and the `version` hook, `cloudhal info` | Every `starters/blog` file has exactly one zone; the index covers every released version; `info --json` is stable |
| B | `init`/`create` write the files; `site.css`; template sync runs `doctor --fix` | A new project has every generated file; a second run changes nothing outside the markers; the template sync passes `--check` |
| C | `cloudhal doctor` (+ `--fix`), the deploy pre-check, theme-check messages | A fixture for each code; an edited `[...path].astro` warns and names its hook; an owner-added `src/pages/about.astro` raises nothing; a peer-range violation is an error |
| D | `cloudhal upgrade` | A project with added dependencies and scripts keeps them; `--to` re-runs the target CLI; a downgrade is refused; the skill's steps work end to end |
| E | `docs/start/upgrading.md` and the links | A grep finds a single stability promise |

- **Rollback.** The new files can be deleted; `site.css` also needs its one import removed. Removing a command later is a breaking change, so it goes in a minor release.

## Security & policy impact

- **No new scopes or approval points.** These are local CLI commands over the owner's own files. MCP and the graph are untouched (invariant 3).
- **The managed block cannot carry a project's text** (§4), so a crafted file name cannot inject instructions into it.
- **`upgrade` never runs an install.** The owner runs the printed command, so package scripts never run without them. `--to` accepts only a semver or `latest`.
- **Input from the project** (AGENTS.md, the manifest) is read with `indexOf` scanners and the precompiled validator, with a length check first (hard rule 13). Zones need no glob matcher: the index lists exact paths plus a few fixed prefixes for the merged, generated and data zones.

## Open questions

1. **After Gap 1, should `upgrade` merge edited platform files 3-way** (the base taken from the recorded release's `@cloudhal/cli` tarball, `git merge-file`), or only offer `<path>.cloudhal-new` copies? Recommendation: decide in Gap 1's RFC, once the platform zone is down to a few files.
2. **Should `platform_edited` become an error for `deploy --release` users,** so they learn before the refusal? Recommendation: no; `theme-check`'s new message is enough.
3. **Copies in `.claude/skills` as well as `.agents/skills`?** Recommendation: yes, until Claude Code reads `.agents/skills`.

## Decisions (2026-12-04)

The owner (Halil) accepted this RFC on 2026-12-04 with the recommended answers ("Yes, accept as recommended"). So:

1. **No 3-way merge in this RFC.** `upgrade` never writes platform files. Whether it later merges edited platform files 3-way or writes `<path>.cloudhal-new` copies is decided in Gap 1's RFC (#396), once the platform zone has moved into packages.
2. **`platform_edited` stays a warning**, also for `deploy --release` users. `theme-check`'s clearer message (the matching older release, or the hook for an edited file) is the signal.
3. **Skills are copied into `.claude/skills/` as well as `.agents/skills/`** until Claude Code reads `.agents/skills`; `doctor` compares the copies.
