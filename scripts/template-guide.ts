/**
 * The project-guide part of a cloudhal-template sync (RFC-0049 phase B): the files `cloudhal init`
 * writes into a new project — `cloudhal.ownership.json`, the AGENTS.md block, the CLAUDE.md line
 * and the coding-agent skills in `.agents/skills/` and `.claude/skills/` — rendered by the
 * published CLI of the version being synced, so the template gets exactly that version's text.
 *
 * RFC-0049 has the sync run `npx @cloudhal/cli@<version> doctor --fix`. The sync instead imports
 * the CLI's pure renderer (`dist/src/project-guide/guide-files.js`, Node built-ins and relative
 * imports only) from the published package next to its starter: the same text `doctor --fix`
 * writes (both call `planProjectGuide`), without installing or running the package, and it works
 * for 0.12.x, which has the renderer but no `doctor` (RFC-0049 phase C added it). A copy made from
 * the template gets the same files from `npx cloudhal doctor --fix`.
 *
 * Node built-ins only, like the rest of the sync.
 */
import { existsSync, lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** The part of `guide-files.ts` the sync calls. */
export interface ProjectGuide {
  planProjectGuide(
    current: (rel: string) => string | undefined,
    options: { readonly version: string; readonly source?: boolean; readonly starter?: string },
  ): { readonly path: string; readonly content: string }[];
}

/** Where a published CLI keeps the renderer, from its starter (`dist/assets/starters/blog`). */
export function guideModulePath(starterDir: string): string {
  return path.resolve(starterDir, "../../../src/project-guide/guide-files.js");
}

/**
 * The renderer of the published CLI that `starterDir` came from, or `undefined` for a release
 * from before RFC-0049 phase B (it has none).
 */
export async function loadProjectGuide(starterDir: string): Promise<ProjectGuide | undefined> {
  const file = guideModulePath(starterDir);
  if (!existsSync(file)) return undefined;
  const mod = (await import(pathToFileURL(file).href)) as Partial<ProjectGuide>;
  if (typeof mod.planProjectGuide !== "function")
    throw new Error(`${file} has no planProjectGuide: not a Cloudhal CLI renderer`);
  return mod as ProjectGuide;
}

/** A template file's text for the renderer; undefined when missing, an error for a non-file. */
function reader(templateDir: string): (rel: string) => string | undefined {
  return (rel) => {
    const abs = path.join(templateDir, rel);
    let info: ReturnType<typeof lstatSync> | undefined;
    try {
      info = lstatSync(abs);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw e;
    }
    if (!info.isFile()) throw new Error(`${abs} is not a regular file: the sync writes files`);
    return readFileSync(abs, "utf8");
  };
}

/**
 * The guide files the template lacks or has out of date, as `[path, bytes]`: generated files
 * whole, AGENTS.md and CLAUDE.md with only their tool-owned parts changed. The manifest names
 * `version` as a released (not source) starter.
 */
export function guideWrites(
  guide: ProjectGuide,
  templateDir: string,
  version: string,
): [path: string, data: Buffer][] {
  const plan = guide.planProjectGuide(reader(templateDir), { version, starter: "blog" });
  return plan.map((f) => [f.path, Buffer.from(f.content)]);
}
