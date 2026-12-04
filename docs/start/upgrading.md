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

**After the upgrade**, run the install command it printed, then check the project:

```bash
npx cloudhal doctor
```

`doctor` reports:
- edited platform files, with their hooks;
- out-of-date agent files;
- toolchain packages whose versions don't fit together.

`npx cloudhal doctor --fix` restores the generated files and the tool-owned parts of shared ones.

Then check your pages in `npx cloudhal dev`, and deploy with `npx cloudhal deploy`. `deploy` runs `doctor` first, and stops only when the toolchain versions don't fit together.

**With a coding agent.** A project made by `cloudhal init` includes the `cloudhal-site-upgrade` skill. It walks an agent through these same steps and asks you before it changes anything.

### Projects from 0.12 and older

A CLI from 0.12 or older has no `upgrade`, `doctor` or `info` command. Run the new CLI with `npx` as shown above. `npx @cloudhal/cli@latest doctor --fix` adds the ownership files to an older project:
- the manifest;
- `AGENTS.md` and `CLAUDE.md`;
- the skills;
- `site.css`.

### Projects with their own routes

New projects use the thin layout (RFC-0050): `@cloudhal/astro-renderer` serves the routes, the layout and the CSS of Cloudhal's markup, so the project keeps only its theme. A project made by an older release keeps its own copies of those files, and they keep working unchanged: `upgrade` never writes them, and `npx cloudhal deploy` builds them as they are. `npx cloudhal deploy --release` refuses such a project, because the signed release is built from the thin starter; its message says the project has the older release layout.

## Deploy-button copies and `deploy --release`

- **Copies of the template.** A project copied from the [Deploy to Cloudflare](/docs/guides/deploy-button) template follows the same rules. Its Dependabot PRs move the dependencies only.
- **`npx cloudhal deploy --release`** installs the signed release of the CLI's own version, built from that version's stock starter. A customized theme deploys with `npx cloudhal deploy`. See [Installing the signed release](/docs/start/installation#installing-the-signed-release).
