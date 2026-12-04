/**
 * `cloudhal doctor --fix` (RFC-0049 §6) writes only:
 *
 * - the generated zone: the manifest, only when it is missing, for the best-matching release
 *   (never over an existing or invalid one), and both copies of the coding-agent skills;
 * - the tool-owned parts of merged files: the AGENTS.md block and the CLAUDE.md line (phase B's
 *   writer, `writeProjectGuide`);
 * - `src/styles/site.css` when it is missing (empty, as the starter ships it);
 * - the `site.css` import at the end of `src/styles/global.css`, only when that file is an
 *   unedited released copy. Otherwise it names the one line to add.
 *
 * Nothing else, never `.cloudhal/`, never the network (invariants 1–4). When the project's release
 * is newer than this CLI it writes nothing: a newer CLI knows that release's files.
 */
import { lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { DoctorContext } from "./doctor-context.ts";
import { MANIFEST_FILE } from "./guide-files.ts";
import { MERGED_FILE_MAX_CHARS, ProjectGuideError } from "./merged-files.ts";
import {
  GLOBAL_CSS,
  importsSiteCss,
  SITE_CSS,
  SITE_CSS_IMPORT,
  withSiteCssImport,
} from "./site-css.ts";
import { releasesOf } from "./starter-index.ts";
import { writeProjectGuide } from "./write-guide.ts";

export interface FixResult {
  /** Project-relative paths written. */
  readonly fixed: string[];
  /** What `--fix` left for the owner, one line each. */
  readonly manual: string[];
}

type Fixer = (ctx: DoctorContext, out: FixResult) => Promise<void>;

/** The manifest (when missing), the skills, the AGENTS.md block and the CLAUDE.md line. */
const fixGuide: Fixer = async (ctx, out) => {
  const { manifest, best } = ctx;
  const writeManifest = manifest.state === "missing" && best !== undefined;
  if (manifest.state === "missing" && !best)
    out.manual.push(
      `${MANIFEST_FILE} not written: no file of this project matches a released starter, so there is no release to record`,
    );
  if (manifest.state === "invalid")
    out.manual.push(`${manifest.problem}: fix it, or delete it and run \`cloudhal doctor --fix\``);
  try {
    const written = await writeProjectGuide(ctx.projectDir, {
      version: writeManifest ? best.version : ctx.cliVersion,
      starter: ctx.starter,
      keepManifest: !writeManifest,
    });
    out.fixed.push(...written);
  } catch (e) {
    if (!(e instanceof ProjectGuideError)) throw e;
    out.manual.push(`agent files not written: ${e.message}`);
  }
};

/** A missing `src/styles/site.css`, empty. */
const fixSiteCss: Fixer = async (ctx, out) => {
  const abs = path.join(ctx.projectDir, SITE_CSS);
  if (await lstat(abs).catch(() => undefined)) return;
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, "");
  out.fixed.push(SITE_CSS);
};

/** The import at the end of an unedited `global.css`; otherwise the line to add by hand. */
const fixGlobalImport: Fixer = async (ctx, out) => {
  const abs = path.join(ctx.projectDir, GLOBAL_CSS);
  const info = await lstat(abs).catch(() => undefined);
  if (!info?.isFile() || info.size > MERGED_FILE_MAX_CHARS) return;
  const bytes = new Uint8Array(await readFile(abs));
  const text = new TextDecoder().decode(bytes);
  if (importsSiteCss(text)) return;
  if (releasesOf(GLOBAL_CSS, bytes, ctx.starter).length === 0) {
    out.manual.push(
      `${GLOBAL_CSS} is edited, so it was left as it is: add this line at its end: ${SITE_CSS_IMPORT}`,
    );
    return;
  }
  await writeFile(abs, withSiteCssImport(text));
  out.fixed.push(GLOBAL_CSS);
};

const FIXERS: readonly Fixer[] = [fixGuide, fixSiteCss, fixGlobalImport];

/** Applies every allowed fix; the paths written (sorted) and what is left to the owner. */
export async function fixProject(ctx: DoctorContext): Promise<FixResult> {
  const out: FixResult = { fixed: [], manual: [] };
  if (ctx.behind) {
    out.manual.push(
      `nothing written: the project comes from Cloudhal ${ctx.release.version}, newer than this CLI (${ctx.cliVersion}); run npx @cloudhal/cli@latest doctor --fix`,
    );
    return out;
  }
  for (const fix of FIXERS) await fix(ctx, out);
  out.fixed.sort((a, b) => (a < b ? -1 : Number(a > b)));
  return out;
}
