/**
 * Every file RFC-0049 phase B writes into a site project, as text: the generated zone
 * (`cloudhal.ownership.json`, both copies of both coding-agent skills) and the tool-owned parts of
 * AGENTS.md and CLAUDE.md. `planProjectGuide` returns only what differs from the project's current
 * files, so a second run plans nothing.
 *
 * Pure (relative imports only): `init` writes the plan through `write-guide.ts`, which validates
 * the manifest first, and `scripts/template-sync.ts` loads this module from the published CLI of
 * the version it syncs, without installing anything.
 */
import { renderAgentRules, SKILL_NAMES } from "./agent-rules.ts";
import { upsertAgentRules, withClaudeImport } from "./merged-files.ts";
import { skillMarkdown } from "./skills-text.ts";

export const MANIFEST_FILE = "cloudhal.ownership.json";
/** Each skill is installed here, and copied (not linked) into the second root (RFC-0049 §5). */
export const SKILL_ROOTS = [".agents/skills", ".claude/skills"] as const;

export interface GuideOptions {
  /** The `@cloudhal/cli` version writing the files (`starter.version`). */
  readonly version: string;
  /** True when that CLI runs from a source checkout: the version may not be released. */
  readonly source?: boolean;
  readonly starter?: string;
  /** True: plan no manifest write (`doctor --fix` keeps an existing manifest as it is). */
  readonly keepManifest?: boolean;
}

export interface GuideFile {
  /** Project-relative, `/` separators. */
  readonly path: string;
  readonly content: string;
}

export interface OwnershipManifestData {
  readonly schemaVersion: 1;
  readonly starter: { readonly name: string; readonly version: string; readonly source?: true };
}

export function ownershipManifest(o: GuideOptions): OwnershipManifestData {
  return {
    schemaVersion: 1,
    starter: {
      name: o.starter ?? "blog",
      version: o.version,
      ...(o.source ? { source: true as const } : {}),
    },
  };
}

/** The generated zone: the manifest and both copies of each skill, sorted by path. */
export function generatedFiles(o: GuideOptions): GuideFile[] {
  const files: GuideFile[] = [
    { path: MANIFEST_FILE, content: `${JSON.stringify(ownershipManifest(o), null, 2)}\n` },
  ];
  for (const root of SKILL_ROOTS)
    for (const name of SKILL_NAMES)
      files.push({ path: `${root}/${name}/SKILL.md`, content: skillMarkdown(name) });
  return files.sort((a, b) => (a.path < b.path ? -1 : Number(a.path > b.path)));
}

/**
 * The writes that bring a project's guide files up to this CLI's: the generated files, AGENTS.md
 * with the managed block and CLAUDE.md with its line. `current` reads a project file's text
 * (`undefined` when missing). Throws, before anything is written, when AGENTS.md's markers are
 * broken (`ProjectGuideError`).
 */
export function planProjectGuide(
  current: (rel: string) => string | undefined,
  o: GuideOptions,
): GuideFile[] {
  const wanted = [
    ...generatedFiles(o).filter((f) => !(o.keepManifest && f.path === MANIFEST_FILE)),
    { path: "AGENTS.md", content: upsertAgentRules(current("AGENTS.md"), renderAgentRules()) },
    { path: "CLAUDE.md", content: withClaudeImport(current("CLAUDE.md")) },
  ];
  return wanted
    .filter((f) => current(f.path) !== f.content)
    .sort((a, b) => (a.path < b.path ? -1 : Number(a.path > b.path)));
}
