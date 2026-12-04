/**
 * `cloudhal info [--json]` (RFC-0049 §6): which starter release the project came from, its files
 * by zone, the platform files it edited with the hook to use instead, and the theme's block
 * types. Offline; it reads no site data (`.cloudhal/` is counted, never entered).
 *
 * `--json` prints one object with these keys, always all of them, arrays sorted:
 *
 * ```jsonc
 * {
 *   "schemaVersion": 1,
 *   "cli": { "version": "0.12.0" },                       // this CLI
 *   "catalogVersion": "1.0",                              // its core surface catalog (RFC-0051)
 *   "manifest": {
 *     "path": "cloudhal.ownership.json",
 *     "state": "present" | "missing" | "invalid",
 *     "problem": null | "<why it is invalid>"
 *   },
 *   "starter": {
 *     "name": "blog",
 *     "version": "0.12.0" | null,                         // null: no manifest and no match
 *     "source": false,                                    // the manifest's starter.source
 *     "from": "manifest" | "inferred" | "unknown",        // inferred: best-matching release
 *     "matched": 83 | null,                               // inferred only: files matching it
 *     "shipped": 83 | null                                // inferred only: files it shipped
 *   },
 *   "zones": { "user": 0, "platform": 0, "merged": 0, "generated": 0, "data": 0 },
 *   "editedPlatform": [{ "path": "src/pages/[...path].astro", "hook": "…" }],
 *   "blockTypes": { "names": ["testimonial"], "problem": null | "<why src/blocks.ts failed>" }
 * }
 * ```
 *
 * Zone counts are files, except `data`, which counts data directories. A platform file is edited
 * when its content (CRLF as LF) is no released content of its path; a released `global.css` with
 * only the `site.css` import `cloudhal doctor --fix` appends is not edited.
 */
import { BUILT_IN_BLOCK_TYPES } from "@cloudhal/core-ts/blocks";
import { CATALOG_VERSION } from "@cloudhal/core-ts/surfaces";
import { cliVersion } from "../assets.ts";
import { loadBlockRegistry } from "../blocks.ts";
import {
  indexedContents,
  MANIFEST_FILE,
  type ManifestRead,
  readManifest,
  scanProject,
} from "../project-guide/project-scan.ts";
import { platformReleases } from "../project-guide/site-css.ts";
import {
  bestMatchingRelease,
  contentHash,
  DEFAULT_STARTER,
  hookFor,
} from "../project-guide/starter-index.ts";
import { ZONES, type Zone } from "../project-guide/zones.ts";

export interface InfoReport {
  readonly schemaVersion: 1;
  readonly cli: { readonly version: string };
  /** RFC-0051 §1: the version of the primitives and built-in blocks this CLI builds with. */
  readonly catalogVersion: string;
  readonly manifest: {
    readonly path: typeof MANIFEST_FILE;
    readonly state: ManifestRead["state"];
    readonly problem: string | null;
  };
  readonly starter: {
    readonly name: string;
    readonly version: string | null;
    readonly source: boolean;
    readonly from: "manifest" | "inferred" | "unknown";
    readonly matched: number | null;
    readonly shipped: number | null;
  };
  readonly zones: Readonly<Record<Zone, number>>;
  readonly editedPlatform: readonly { readonly path: string; readonly hook: string }[];
  readonly blockTypes: { readonly names: readonly string[]; readonly problem: string | null };
}

/** The theme's own block type names (the built-ins left out), or why `src/blocks.ts` failed. */
async function themeBlockTypes(projectDir: string): Promise<InfoReport["blockTypes"]> {
  const builtIn = new Set(BUILT_IN_BLOCK_TYPES.map((t) => t.name));
  try {
    const names = (await loadBlockRegistry(projectDir))
      .list()
      .map((t) => t.name)
      .filter((n) => !builtIn.has(n));
    return { names: names.sort(), problem: null };
  } catch (e) {
    return { names: [], problem: (e as Error).message };
  }
}

export async function info(options: { projectDir: string }): Promise<InfoReport> {
  const { projectDir } = options;
  const read = await readManifest(projectDir);
  const manifest = read.state === "present" ? read.manifest : undefined;
  const name = manifest?.starter.name ?? DEFAULT_STARTER;
  const scan = await scanProject(projectDir, name);
  const contents = await indexedContents(projectDir, scan, name);

  const zones = Object.fromEntries(ZONES.map((z) => [z, 0])) as Record<Zone, number>;
  const editedPlatform: { path: string; hook: string }[] = [];
  for (const file of scan.files) {
    zones[file.zone]++;
    if (file.zone !== "platform") continue;
    const bytes = contents.get(file.path);
    if (!bytes || platformReleases(file.path, bytes, name).length === 0)
      editedPlatform.push({ path: file.path, hook: hookFor(file.path, name) ?? "" });
  }

  const hashes = new Map([...contents].map(([p, bytes]) => [p, contentHash(bytes)]));
  const best = manifest ? undefined : bestMatchingRelease(hashes, name);
  const starter: InfoReport["starter"] = manifest
    ? {
        name,
        version: manifest.starter.version,
        source: manifest.starter.source ?? false,
        from: "manifest",
        matched: null,
        shipped: null,
      }
    : {
        name,
        version: best?.version ?? null,
        source: false,
        from: best ? "inferred" : "unknown",
        matched: best?.matched ?? null,
        shipped: best?.shipped ?? null,
      };

  return {
    schemaVersion: 1,
    cli: { version: await cliVersion() },
    catalogVersion: CATALOG_VERSION,
    manifest: {
      path: MANIFEST_FILE,
      state: read.state,
      problem: read.state === "invalid" ? read.problem : null,
    },
    starter,
    zones,
    editedPlatform,
    blockTypes: await themeBlockTypes(projectDir),
  };
}

/** `cloudhal info` without `--json`: the report as lines. */
export function describeInfo(r: InfoReport): string[] {
  const s = r.starter;
  const release =
    s.from === "manifest"
      ? `${s.name} ${s.version}${s.source ? " (from a source checkout)" : ""} (${MANIFEST_FILE})`
      : s.from === "inferred"
        ? `${s.name} ${s.version} (inferred: ${s.matched} of its ${s.shipped} files match; no valid ${MANIFEST_FILE})`
        : `${s.name}, release unknown (no valid ${MANIFEST_FILE}, and no file matches a release)`;
  const lines = [
    `cloudhal ${r.cli.version}`,
    `catalog: core ${r.catalogVersion}`,
    `starter: ${release}`,
  ];
  if (r.manifest.problem) lines.push(`warning: ${r.manifest.problem}`);
  lines.push(`files: ${ZONES.map((z) => `${z} ${r.zones[z]}`).join(", ")}`);
  if (r.editedPlatform.length) {
    lines.push("edited platform files (use the hook instead of editing them):");
    for (const e of r.editedPlatform) lines.push(`  ${e.path} → ${e.hook}`);
  } else lines.push("edited platform files: none");
  lines.push(
    r.blockTypes.problem
      ? `theme block types: ${r.blockTypes.problem}`
      : `theme block types: ${r.blockTypes.names.join(", ") || "none"}`,
  );
  return lines;
}
