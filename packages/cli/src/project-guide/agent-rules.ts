/**
 * The managed AGENTS.md block of RFC-0049 §4, rendered only from the zone rules (`zones.ts`) and
 * the fixed text here: the project contributes no text to it, so a crafted file name cannot put
 * instructions into it. The BEGIN marker carries no CLI version, so the block changes only when
 * its text does.
 *
 * Pure (relative imports only): `scripts/template-sync.ts` runs it from a published CLI tarball
 * without installing anything.
 */
import {
  GENERATED_PATHS,
  GENERATED_PREFIXES,
  MERGED_PATHS,
  MERGED_TOOL_PARTS,
  PLATFORM_HOOKS,
  STARTER_PLATFORM_PATHS,
  USER_PATHS,
  USER_PREFIXES,
} from "./zones.ts";

export const RULES_BEGIN = "<!-- BEGIN:cloudhal-agent-rules v=1 -->";
/** Any version of the BEGIN marker: a later `v=` is found and replaced too. */
export const RULES_BEGIN_PREFIX = "<!-- BEGIN:cloudhal-agent-rules";
export const RULES_END = "<!-- END:cloudhal-agent-rules -->";

/** The coding-agent skills `init` installs (RFC-0049 §5), in the order the block names them. */
export const SKILL_NAMES = ["cloudhal-theme-block", "cloudhal-site-upgrade"] as const;

/** RFC-0049 §7's promise as the block quotes it. */
const STABILITY = [
  "Cloudhal is 0.x. Across 0.x releases the files you own keep working (`src/blocks.ts`,",
  "  `src/settings.ts`, `src/strings.ts`, the exports of `src/theme.ts`, and every `@cloudhal/*`",
  "  export a released starter imports; a change that would break them ships with a deprecated",
  "  fallback). Platform files keep working unedited; if you edit one, merging later changes into it",
  "  is yours (`npx cloudhal doctor` lists them, with the hook to use instead). Shared and generated",
  "  files are refreshed by tools, only in their tool-owned parts. Anything else may change in a",
  "  minor release, with a changelog entry: CLI flags, `cloudhal.json` keys, MCP tools. To upgrade,",
  "  run `npx @cloudhal/cli@latest upgrade` (the cloudhal-site-upgrade skill walks through it). It",
  "  moves `astro`, `@astrojs/cloudflare` and `wrangler` together with `@cloudhal/*`.",
];

const code = (s: string) => `\`${s}\``;

/**
 * Paths grouped by directory in first-seen order, a directory with several files as
 * `dir/{a,b}.ext` (or `dir/{a.ts,b.css}` when the extensions differ); top-level files one by one.
 */
export function compactPaths(paths: readonly string[]): string[] {
  const byDir = new Map<string, string[]>();
  for (const p of paths) {
    const cut = p.lastIndexOf("/");
    const dir = cut < 0 ? "" : p.slice(0, cut + 1);
    const names = byDir.get(dir) ?? [];
    names.push(p.slice(cut + 1));
    byDir.set(dir, names);
  }
  const out: string[] = [];
  for (const [dir, names] of byDir) {
    if (names.length === 1 || dir === "") {
      out.push(...names.map((n) => code(`${dir}${n}`)));
      continue;
    }
    const exts = names.map((n) => (n.lastIndexOf(".") > 0 ? n.slice(n.lastIndexOf(".")) : ""));
    const ext = exts.every((e) => e && e === exts[0]) ? (exts[0] as string) : "";
    const stems = ext ? names.map((n) => n.slice(0, -ext.length)) : names;
    out.push(code(`${dir}{${stems.join(",")}}${ext}`));
  }
  return out;
}

/** The platform paths this CLI's starter ships, with their hooks, in the rules' order. */
const starterPlatform = () =>
  Object.entries(PLATFORM_HOOKS).filter(([p]) => STARTER_PLATFORM_PATHS.has(p));

/**
 * The starter's platform paths grouped by hook, in the rules' order, then one line for the
 * platform files of older releases (RFC-0050: the package serves them now).
 */
function platformLines(): string[] {
  const byHook = new Map<string, string[]>();
  for (const [p, hook] of starterPlatform()) {
    const paths = byHook.get(hook) ?? [];
    paths.push(p);
    byHook.set(hook, paths);
  }
  return [
    ...[...byHook].map(([hook, paths]) => `  - ${compactPaths(paths).join(", ")} → ${hook}`),
    "  - a project made by an older release may also have its own routes, layout and package",
    "    stylesheets (`src/pages/[...path].astro` and its endpoints, `src/layouts/Base.astro`,",
    "    `src/middleware.ts`, `src/styles/features/{chrome,surfaces,…}.css`): platform files too;",
    "    `npx cloudhal doctor` names each with its hook",
  ];
}

function userLines(): string[] {
  const platform = starterPlatform().map(([p]) => p);
  const trees = USER_PREFIXES.map((prefix) => {
    const except = platform.filter((p) => p.startsWith(prefix));
    return except.length ? `${code(prefix)} (not ${except.map(code).join(", ")})` : code(prefix);
  });
  return [
    `  - ${compactPaths([...USER_PATHS]).join(", ")}`,
    `  - the trees ${trees.join(", ")}`,
    "  - every file you add, such as a page under `src/pages/` or a stylesheet under `src/styles/`",
  ];
}

function sharedLines(): string[] {
  return [...MERGED_PATHS].map((p) => {
    const part = Object.hasOwn(MERGED_TOOL_PARTS, p) ? MERGED_TOOL_PARTS[p] : undefined;
    return `  - ${code(p)}: tools own ${part ?? "a part"}; the rest is yours`;
  });
}

/** The managed block, BEGIN marker to END marker, without a trailing newline. */
export function renderAgentRules(): string {
  const generated = [...GENERATED_PATHS, ...GENERATED_PREFIXES.map((p) => `${p}*/`)];
  return [
    RULES_BEGIN,
    "# Cloudhal site project",
    "",
    "This is an Astro theme for a Cloudhal site. Pages, entries, menus and design are data in the",
    "site graph: change them with the MCP tools (`cloudhal mcp`), never by editing files.",
    "",
    "- Yours (releases never write these):",
    ...userLines(),
    "- Platform, do not edit (use instead):",
    ...platformLines(),
    "- Shared:",
    ...sharedLines(),
    `- Generated, never edit: ${generated.map(code).join(", ")}`,
    "- Never touch: `.cloudhal/` (the site's content)",
    `- Skills: ${SKILL_NAMES.map((n) => code(`.agents/skills/${n}`)).join(", ")}.`,
    "  `skills/` (if present) replaces the MCP skills content agents get; it is not for you.",
    "- `deploy --release` deploys the stock theme only; a customized theme deploys with `cloudhal deploy`.",
    "- Before you finish: run `npx cloudhal doctor` (it lists edited platform files with their hooks;",
    "  it should list none), then check the page in `npx cloudhal dev`.",
    `- Stability: ${STABILITY.join("\n")}`,
    RULES_END,
  ].join("\n");
}
