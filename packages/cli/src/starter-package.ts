/**
 * A starter's `package.json` with the dependency specs a project installs, as `cloudhal init`
 * writes them and `cloudhal upgrade` moves them (RFC-0049 §6):
 *
 * - **published CLI:** the shipped starter (`dist/assets/starters/<name>`) already names real
 *   versions: `scripts/build-packages.ts` filled in `workspace:*` (the release, every
 *   `@cloudhal/*` is in one fixed changeset group) and `catalog:` (the pnpm catalog, Astro as the
 *   monorepo installed it) with `materializeDependencies`;
 * - **inside a pnpm workspace:** kept as they are (`workspace:*`, `catalog:`);
 * - **from a source checkout, anywhere else:** `@cloudhal/*` linked to that checkout (its version
 *   need not be on npm yet), `catalog:` filled in from the checkout.
 */
import { access, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { materializeDependencies, monorepoRoot, monorepoVersions } from "./assets.ts";

type Json = Record<string, unknown>;

async function exists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

/** Walks up from `dir` to find a pnpm workspace root (so copied starters keep `workspace:*` links). */
export async function findWorkspaceRoot(dir: string): Promise<string | undefined> {
  let cur = path.resolve(dir);
  for (;;) {
    if (await exists(path.join(cur, "pnpm-workspace.yaml"))) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) return undefined;
    cur = parent;
  }
}

export interface StarterPackage {
  readonly pkg: Json;
  /** True when the project is inside a pnpm workspace: specs kept as the starter has them. */
  readonly inWorkspace: boolean;
  /** The source checkout `@cloudhal/*` is linked to, when running from one. */
  readonly linkedTo?: string;
}

export interface StarterPackageOptions {
  /** The folder the project will live in when `projectDir` is a staging folder (init). */
  readonly finalDir?: string;
  /**
   * More `@cloudhal/*` names to give an installable spec (the project's own, `upgrade`): added to
   * `dependencies` when the starter has none for them, pinned like the starter's `@cloudhal/cli`.
   * A name the source checkout has no package for is left out.
   */
  readonly extraCloudhal?: readonly string[];
}

const CLI = "@cloudhal/cli";

/** The starter's `@cloudhal/cli` spec (every `@cloudhal/*` is released at the same version). */
function cliSpec(pkg: Json): string | undefined {
  for (const map of ["dependencies", "devDependencies"]) {
    const deps = pkg[map] as Record<string, string> | undefined;
    if (deps && Object.hasOwn(deps, CLI)) return deps[CLI];
  }
  return undefined;
}

function withExtras(pkg: Json, names: readonly string[], spec: string | undefined): Json {
  if (!spec || names.length === 0) return pkg;
  const deps = { ...((pkg.dependencies as Record<string, string> | undefined) ?? {}) };
  for (const name of names) if (!Object.hasOwn(deps, name)) deps[name] = spec;
  return { ...pkg, dependencies: deps };
}

/** The `package.json` of the starter in `starterDir`, with the specs a project in `projectDir` installs. */
export async function starterPackage(
  starterDir: string,
  projectDir: string,
  options: StarterPackageOptions = {},
): Promise<StarterPackage> {
  const raw = JSON.parse(await readFile(path.join(starterDir, "package.json"), "utf8")) as Json;
  const extra = options.extraCloudhal ?? [];
  const inWorkspace = (await findWorkspaceRoot(projectDir)) !== undefined;
  const repo = inWorkspace ? undefined : await monorepoRoot();
  if (!repo) return { pkg: withExtras(raw, extra, cliSpec(raw)), inWorkspace };
  const versions = await monorepoVersions(repo);
  const known = extra.filter((n) => versions.dirs?.[n] !== undefined);
  const pkg = materializeDependencies(withExtras(raw, known, "workspace:*"), versions, {
    // real paths, so the relative link survives symlinked folders (macOS /var → /private/var)
    linkFrom: await realpath(options.finalDir ?? projectDir),
  });
  return { pkg, inWorkspace, linkedTo: repo };
}
