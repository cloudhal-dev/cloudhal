# Upgrading

How Cloudhal releases treat your project, and how to move it to a new release. This page holds Cloudhal's one stability promise; other pages link here.

## What stays stable

Cloudhal is 0.x. Across 0.x releases:

- **The files you own keep working.** These are `src/blocks.ts`, `src/settings.ts`, `src/strings.ts`, the exports of `src/theme.ts`, and every `@cloudhal/*` export a released starter imports.
  - A change that would break them ships with a deprecated fallback.
  - CI builds frozen copies of earlier starters against every release.
- **Platform files keep working unedited.** If you edit one, merging later changes into it is yours. `cloudhal doctor` lists them, with the hook to use instead.
- **Shared and generated files** are refreshed by tools, only in their tool-owned parts.
- **Anything else** may change in a minor release, with a changelog entry. That includes CLI flags, `cloudhal.json` keys and MCP tools.

In 0.x a minor version may break, so read the [release notes](https://github.com/cloudhal-dev/cloudhal/releases) before you move across one.

## Which files are yours

`cloudhal info` shows each file's zone. The CLI decides zones from the release your project was copied from, which `cloudhal.ownership.json` records.

| Zone | What it means | Examples |
|---|---|---|
| Yours (`user`) | Releases never write these. Every file you add is yours too. | `src/blocks.ts`, `src/theme.ts`, `src/settings.ts`, `src/components/blocks/`, `src/styles/site.css`, `public/` |
| Platform | Cloudhal's code, copied once. It keeps working while unedited. | `src/styles/global.css`, `astro.config.mjs`, `src/env.d.ts`; in a project made by an older release also its own routes (`src/pages/[...path].astro` and the endpoints), `src/layouts/Base.astro`, `src/middleware.ts` and the stylesheets in `src/styles/features/` that style Cloudhal's markup |
| Shared (`merged`) | Your content plus a part a tool owns. | `AGENTS.md` (the block between the `cloudhal-agent-rules` markers), `CLAUDE.md` (the `@AGENTS.md` line), `package.json` (the platform dependency set) |
| Generated | Tools write these. | `cloudhal.ownership.json`, `.agents/skills/cloudhal-*/`, `.claude/skills/cloudhal-*/` |
| Data | Your site's content and local state. | `.cloudhal/` |

**Put your CSS in `src/styles/site.css`.** `global.css` imports it last, so you never need to edit a platform stylesheet. To change what a platform file does, use the hook `cloudhal doctor` names for it, such as a block type, a `theme.ts` component or a setting. When no hook fits, open a feature request instead of patching the file.

## Upgrade a project

From the project folder:

```bash
npx @cloudhal/cli@latest upgrade --dry-run
```

The dry run prints the plan and writes nothing. The plan covers two things:
- the `package.json` changes: only the platform set (`@cloudhal/*`, `astro`, `@astrojs/cloudflare`, `wrangler`, Tailwind, `better-sqlite3`), with every other entry kept;
- the generated and shared files it would refresh.

Then run:

```bash
npx @cloudhal/cli@latest upgrade
```

**What `upgrade` does:**
- It updates the platform dependency set, the release recorded in `cloudhal.ownership.json`, the managed block in `AGENTS.md`, the `CLAUDE.md` line and the coding-agent skills.
- It prints the install command for your package manager. It never runs the install itself.
- It never writes platform files or `.cloudhal/`.
- It refuses to move to a release older than the one your project records, unless you pass `--allow-downgrade`.

**Pick a version.** Without `--to`, the target is the version of the CLI you run (`@latest` above). For an exact version, use `--to`:

```bash
npx cloudhal upgrade --to 0.13.0
```

**After the upgrade**, run the install command it printed. A project made before the thin layout then moves its platform files (see [Move to the thin layout](#move-to-the-thin-layout)):

```bash
npx cloudhal upgrade --files --dry-run
npx cloudhal upgrade --files
```

Then check the project:

```bash
npx cloudhal doctor
```

`doctor` reports:
- edited platform files, with their hooks;
- out-of-date agent files;
- toolchain packages whose versions don't fit together. When it names `@astrojs/cloudflare`, run `npx cloudhal upgrade` and reinstall. Do not run `cf migrate`, even if a build error suggests it: it replaces your `dev`, `build` and `deploy` scripts. Adapter 14 and 15 both work, and `cloudhal deploy` uses Wrangler with either. New projects still get 14, and `cloudhal upgrade` sets the version of the starter, so it moves a project that chose 15 back to 14;
- theme block types named like a surface primitive (`card` beside `Card`), a warning only;
- a theme component for a primitive (`blocks: { Tabs: MyTabs }` in `theme.ts`) that lacks a `data-slot` its runtime module binds by (`override_missing_slots`, a warning): spread the `slots(part)` prop the component gets, such as `<div {...slots("list")}>`;
- CSS on the old Tabs classes (`.ch-tabs__radio`, `.ch-tabs__tab`, …), which markup 2 no longer writes (`legacy_markup_selectors`): a warning when `theme.ts` sets `markup: 2`, a note otherwise, since they stop matching at catalog major 2. Style the parts by `data-slot` instead.
- an origin-trial token in `cloudhal.json` (`agents.originTrialToken`) that has expired (`origin_trial_expired`), names another host than the one it is set for (`origin_trial_origin`), or cannot be read as a Chrome token (`origin_trial_unreadable`). All three are warnings, read from the token itself without network. Renew the token at Chrome's origin trials console and replace it.

`npx cloudhal doctor --fix` restores the generated files and the tool-owned parts of shared ones.

Then check your pages in `npx cloudhal dev`, and deploy with `npx cloudhal deploy`. `deploy` runs `doctor` first, and stops only when the toolchain versions don't fit together.

`dev` and `deploy` also refuse a theme block type named `ch-…` (those names are kept for Cloudhal's built-ins) or named like a built-in. Rename the type in `src/blocks.ts` and `theme.ts`, then move the stored content with `npx cloudhal blocks rename <old> <new>` (`--dry-run` first; `--remote` for the deployed site, after deploying the new name).

**Unknown component names are refused.** Since the catalog checks (RFC-0051 §3), a page, article or footer write that adds a component, block type or directive the site does not know is refused with `unknown_component` (422), and the refusal lists the nearest names the site knows. One the site's renderer does not draw yet is refused with `catalog_unsupported` (409): deploy the current site first. Names already stored are kept, and so are names that translations, edition copies, imports of another A2UI catalog, `push`, `pull` and `import` bring along; they are reported as `unknownBlocks`. If a workflow of yours depends on writing such names, set `CLOUDHAL_CATALOG_UNKNOWN=keep` on the admin Worker (a secret, which `deploy` keeps: `npx wrangler secret put CLOUDHAL_CATALOG_UNKNOWN --name <name>-admin`), in the environment of `cloudhal studio`, `dev` and `mcp`, or in the Docker image's `.env`. It keeps and reports them as before, until the next minor release removes the flag.

**Blocks that stop drawing.** A new theme or catalog can leave stored content that no longer fits: a block type the theme dropped, a setting it renamed or removed. The site shows a gap there (in preview, a placeholder that says why). After `npx cloudhal deploy`, the CLI asks the deployment to check the published pages, articles and footer against the catalog it just deployed, once the new site Worker answers, and prints how many blocks no longer draw (an audit row `catalog.check` in Activity). The check never fails a deploy: when the site Worker does not report the new catalog in time, or the admin is older, it prints a warning and goes on. Studio's **Content › Block health** lists every such block in the drafts or on the live site, and the page and article editors show a banner over theirs. **Repair** fixes what it can in the drafts (the catalog's migrations, then deterministic fixes: unknown settings dropped, missing required ones filled from the block's example; never a guessed name, never rewritten Markdown), takes one snapshot and never publishes; the rest needs a person. Agents use `list_broken_blocks` (`content:read`) and `repair_blocks` (`content:write`, through the agent's mode and approvals). One `repair_blocks` call, or one `POST /api/sites/:siteId/broken-blocks/repair`, writes at most 50 nodes, whatever `limit` asks for; while the answer has a `nextCursor`, nodes remain, and the next call goes on from it (Studio does this by itself, with one snapshot per call). In auto mode, a publish that would take an article with blocks that do not draw live waits for a person.

**With a coding agent.** A project made by `cloudhal init` includes the `cloudhal-site-upgrade` skill. It walks an agent through these same steps and asks you before it changes anything.

### Projects from 0.12 and older

A CLI from 0.12 or older has no `upgrade`, `doctor` or `info` command. Run the new CLI with `npx` as shown above. `npx @cloudhal/cli@latest doctor --fix` adds the ownership files to an older project:
- the manifest;
- `AGENTS.md` and `CLAUDE.md`;
- the skills;
- `site.css`.

### Move to the thin layout

New projects use the thin layout (RFC-0050): `@cloudhal/astro-renderer` serves the routes, the layout and the CSS of Cloudhal's markup, so the project keeps only its theme. A project made by an older release keeps its own copies of those files, and they keep working unchanged: `upgrade` never writes them, and `npx cloudhal deploy` builds them as they are. `npx cloudhal deploy --release` refuses such a project, because the signed release is built from the thin starter; its message says the project has the older release layout.

`npx cloudhal upgrade --files` moves such a project to the thin layout. Run it after `upgrade` and the install, with the installed CLI:

- **It checks first.** It refuses unless the installed `@cloudhal/cli` is the version it upgrades to, the installed renderer has the kit, and every file it removes or rewrites is committed in git. Outside git it copies each of those files to `<path>.cloudhal-old` first. `--dry-run` prints the plan and writes nothing.
- **The route unit moves whole or not at all.** The catch-all route `src/pages/[...path].astro`, `src/layouts/Base.astro` and the chrome components (`MenuPanel`, `NavLink`, `NavMenu`, `SearchDialog`) import each other. When none of them is edited, they are removed with the unedited endpoints and `src/middleware.ts`, and `kit` is added to `astro.config.mjs`. An endpoint you edited stays, and its kit switch stays off.
- **An edited unit stays, and kit mode stays off.** You get `astro.config.mjs.cloudhal-new` and `src/styles/global.css.cloudhal-new` to compare, and the report names the hook that replaces each edit. For example, a route patched so the header lies over your own hero block becomes `overlaysHeader` on that block's type in `src/blocks.ts`.
- **The CSS moves with it.** The package stylesheets you did not edit are removed, and `src/styles/global.css` becomes the short one that imports the package tokens. A stylesheet you edited stays, and the new `global.css` imports it.
- **Your files are never written.** `src/theme.ts`, `src/settings.ts`, your templates and `src/styles/site.css` stay as they are. A file of yours that imports one of the moved files keeps that file in place. Kit mode finds the templates your old route imported by their paths, so the site renders as before. The report prints the `defineTheme({ templates })` snippet you can add to `src/theme.ts` to name them yourself.

Run `npx cloudhal doctor` and check your pages in `npx cloudhal dev` afterwards. A second `upgrade --files` has nothing left to move.

## Deploy-button copies and `deploy --release`

- **Copies of the template.** A project copied from the [Deploy to Cloudflare](/docs/guides/deploy-button) template follows the same rules. Its Dependabot PRs move the dependencies only.
- **`npx cloudhal deploy --release`** installs the signed release of the CLI's own version, built from that version's stock starter. A customized theme deploys with `npx cloudhal deploy`. See [Installing the signed release](/docs/start/installation#installing-the-signed-release).
