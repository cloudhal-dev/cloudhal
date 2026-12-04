/**
 * The two coding-agent skills of RFC-0049 §5, `cloudhal-theme-block` (RFC-0017 §5) and
 * `cloudhal-site-upgrade`, as SKILL.md text. They are embedded here rather than shipped as `.md`
 * files because the package build copies only code and a few asset types. The frontmatter uses
 * only the six spec fields (hard rule 8); Cloudhal data is in `metadata` as `cloudhal.*` strings.
 *
 * Each skill starts with `npx cloudhal info --json`, so its guidance matches the installed CLI,
 * and verifies with `npx cloudhal doctor`. The upgrade skill drives `cloudhal upgrade` (RFC-0049
 * phase D), then the install and `cloudhal upgrade --files` (RFC-0050 §8), with a one-line route
 * for CLIs from before `upgrade`.
 *
 * Pure (no imports), like `agent-rules.ts`.
 */

export const SKILL_SCHEMA_VERSION = "1";

interface SkillText {
  readonly description: string;
  readonly compatibility: string;
  readonly body: readonly string[];
}

const COMPATIBILITY =
  "A Cloudhal site project (cloudhal init, npm create cloudhal) on Node 24 with its dependencies installed.";

const THEME_BLOCK: SkillText = {
  description:
    "Add or change a block type in this Cloudhal theme - declare it in src/blocks.ts, write its Astro component, map it in src/theme.ts and style it in src/styles/site.css - without editing platform files. Use when the owner wants a new kind of block (a testimonial, a pricing table, a team grid) or a different look for one.",
  compatibility: `${COMPATIBILITY} Uses npx cloudhal info, npx cloudhal doctor, npx cloudhal dev and the Cloudhal MCP tools list_block_types and render_page.`,
  body: [
    "# Theme block",
    "",
    "A block type is data (its name, fields and example) plus this theme's component for it. Content that uses it lives in the site graph, not in files.",
    "",
    "## Steps",
    "",
    "1. Run `npx cloudhal info --json`. Note `starter.version`, `blockTypes.names` (the types this theme already declares) and `editedPlatform`. If `blockTypes.problem` is set, `src/blocks.ts` does not load: fix that first.",
    "2. Pick the name: plain English, lower-case words joined by `-` (`testimonial`, `pricing-table`), the same in every theme. Never prefix it with the theme's name or `ch-`. The built-ins (`callout`, `button`, `embed`, `faq`) are reserved: to restyle one, map your component to its name in step 4 and declare nothing.",
    "3. Declare the type in `src/blocks.ts` (`blockTypes`): `name`; `title` and `description` per language; `icon`; `category`; `where` (`section`, `body`); `content` (`markdown`, or leave it out); `props`, a JSON Schema object with `additionalProperties: false`; and an `example`. Keep the file data only, with type imports only: the CLI loads it on its own.",
    "4. Write the component in `src/components/blocks/<Name>.astro`. It receives `{ props, content, contentHtml, media }` (and `section` on pages); `contentHtml` is already safe HTML. Map it in `src/theme.ts`: add `<name>: <Name>` to `blocks`.",
    "5. Put its CSS in `src/styles/site.css` (`src/styles/global.css` imports it last), scoped to the block's own class.",
    "6. Check it. Run `npx cloudhal dev`. With the MCP tools (`npx cloudhal mcp`), `list_block_types` lists the type with your fields; add the block to a draft page through the MCP tools and `render_page` that page. Run `npx cloudhal doctor`: it lists no edited platform file (`platform_edited`) and no error.",
    "",
    "## Never",
    "",
    "- Edit a platform file (`src/styles/global.css`, `astro.config.mjs`, `src/env.d.ts`, …; in a project from an older release also its own `src/pages/[...path].astro`, `src/layouts/Base.astro` and the package stylesheets in `src/styles/features/`). The managed block in `AGENTS.md` lists them with the hook to use instead.",
    "- Write pages, entries, menus or settings as files: they are site data, changed through the MCP tools.",
    "- Touch `.cloudhal/` (the site's content).",
    "",
    "When the hooks cannot do what the owner wants, stop and write the owner a feature request (what the block needs, which hook is missing) instead of a patch to a platform file.",
  ],
};

const SITE_UPGRADE: SkillText = {
  description:
    "Upgrade this Cloudhal site project to a newer Cloudhal release with cloudhal upgrade, moving @cloudhal/* together with astro, @astrojs/cloudflare and wrangler, then its platform files with cloudhal upgrade --files, after showing the owner each plan. Use when the owner asks to update or upgrade Cloudhal.",
  compatibility: `${COMPATIBILITY} Uses npx cloudhal info, npx cloudhal upgrade, npx cloudhal doctor and npm view (the npm registry).`,
  body: [
    "# Site upgrade",
    "",
    "`cloudhal upgrade` moves the platform dependencies together and never rewrites the owner's files. Platform files keep working unedited; an edited one is the owner's to merge.",
    "",
    "## Steps",
    "",
    "1. Run `npx cloudhal info --json`: `cli.version` is the installed CLI, `starter.version` the release the project comes from, `editedPlatform` the platform files edited since. Tell the owner which those are: the upgrade leaves them as they are.",
    "2. Pick the target: the version the owner names, else the latest (`npm view @cloudhal/cli version`). Read its release notes (https://github.com/cloudhal-dev/cloudhal/releases); in 0.x a minor release may break.",
    "3. Run `npx cloudhal upgrade --to <target> --dry-run` and show the owner the plan: the `package.json` changes (only the platform set; every other entry is kept) and the files it would write. It refuses a target older than `starter.version`; add `--allow-downgrade` only when the owner asks to move back.",
    "4. On the owner's approval run `npx cloudhal upgrade --to <target>`, then the install command it prints (it never installs).",
    "5. Move the platform files with the installed CLI: run `npx cloudhal upgrade --files --dry-run` and show the owner the plan. A project from before the thin layout (its own `src/pages/[...path].astro`, `src/layouts/Base.astro`, package stylesheets) moves to kit mode; a thin one has nothing to move. Edited platform files stay, with a `.cloudhal-new` copy and the hook to use instead; `src/theme.ts` and the owner's other files are never written. It refuses paths with uncommitted changes: commit first. On approval run `npx cloudhal upgrade --files`. Add the `defineTheme({ templates })` snippet it prints to `src/theme.ts` only when the owner asks.",
    "6. Run `npx cloudhal doctor`: it must report no `toolchain_skew` error.",
    "7. Check the site in `npx cloudhal dev`. Deploy only when the owner asks.",
    "",
    'A CLI from before `upgrade` (Cloudhal 0.12 and older) answers `unknown command "upgrade"`: run `npx @cloudhal/cli@latest upgrade` (or `@<target>`) in its place, with the same flags but without `--to`.',
    "",
    "## Never",
    "",
    "- Copy newer platform files over the project's, edit them to match a release, or delete them by hand: `upgrade --files` moves them, and only whole.",
    "- Run an install or a deploy the owner has not approved.",
    "- Touch `.cloudhal/` (the site's content).",
  ],
};

const SKILLS: Readonly<Record<string, SkillText>> = {
  "cloudhal-theme-block": THEME_BLOCK,
  "cloudhal-site-upgrade": SITE_UPGRADE,
};

/** The SKILL.md text of one coding-agent skill (`SKILL_NAMES` in `agent-rules.ts`). */
export function skillMarkdown(name: string): string {
  const skill = Object.hasOwn(SKILLS, name) ? SKILLS[name] : undefined;
  if (!skill) throw new Error(`no coding-agent skill named ${name}`);
  return [
    "---",
    `name: ${name}`,
    `description: ${skill.description}`,
    "license: Apache-2.0",
    `compatibility: ${skill.compatibility}`,
    "metadata:",
    `  cloudhal.schemaVersion: "${SKILL_SCHEMA_VERSION}"`,
    '  cloudhal.audience: "coding-agent"',
    '  cloudhal.managed: "true"',
    "---",
    "",
    ...skill.body,
    "",
  ].join("\n");
}
