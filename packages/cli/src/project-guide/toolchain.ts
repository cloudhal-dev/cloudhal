/**
 * `toolchain_skew` (RFC-0049 §6): the installed toolchain set — `astro`, `@astrojs/cloudflare`,
 * `@cloudflare/vite-plugin`, `wrangler` and every `@cloudhal/*` — checked against the
 * `peerDependencies` ranges its members declare for each other. Offline: it reads only installed
 * `package.json` files.
 *
 * Resolution follows Node's: a package is looked up in `node_modules/` of the project and of every
 * directory above it. One not found there is looked up from the real directory of each package
 * already found, the way that package loads it (pnpm keeps `@cloudflare/vite-plugin` beside
 * `@astrojs/cloudflare`, not in the project's `node_modules/`). A package not installed is
 * skipped; a range the semver check cannot read is skipped too.
 */
import type { Dirent } from "node:fs";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { satisfies } from "./semver-range.ts";

/** The named members of the set; `@cloudhal/*` is added from what is installed. */
export const TOOLCHAIN = ["astro", "@astrojs/cloudflare", "@cloudflare/vite-plugin", "wrangler"];
export const CLOUDHAL_SCOPE = "@cloudhal";
/** Far above any real package.json; a larger one is not read. */
const MAX_PACKAGE_JSON = 1024 * 1024;

export interface InstalledPackage {
  readonly name: string;
  readonly version: string;
  readonly peerDependencies: Readonly<Record<string, string>>;
  /** The package's real directory (symbolic links resolved). */
  readonly dir: string;
}

export interface PeerViolation {
  /** The installed package that is out of range, and its version. */
  readonly name: string;
  readonly version: string;
  /** The range it violates, and the package (`name@version`) that declares it. */
  readonly range: string;
  readonly by: string;
}

/** Every directory from `dir` up to the file-system root. */
function ancestors(dir: string): string[] {
  const out: string[] = [];
  for (let cur = path.resolve(dir); ; cur = path.dirname(cur)) {
    out.push(cur);
    if (path.dirname(cur) === cur) return out;
  }
}

async function readPackage(dir: string): Promise<InstalledPackage | undefined> {
  const file = path.join(dir, "package.json");
  const info = await stat(file).catch(() => undefined);
  if (!info?.isFile() || info.size > MAX_PACKAGE_JSON) return undefined;
  try {
    const pkg = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
    if (typeof pkg.name !== "string" || typeof pkg.version !== "string") return undefined;
    const peers: Record<string, string> = {};
    const raw = pkg.peerDependencies;
    if (raw && typeof raw === "object")
      for (const [k, v] of Object.entries(raw)) if (typeof v === "string") peers[k] = v;
    return {
      name: pkg.name,
      version: pkg.version,
      peerDependencies: peers,
      dir: await realpath(dir),
    };
  } catch {
    return undefined;
  }
}

/** `name` as Node resolves it from `fromDir`, or `undefined` when it is not installed. */
export async function resolveFrom(
  fromDir: string,
  name: string,
): Promise<InstalledPackage | undefined> {
  for (const dir of ancestors(fromDir)) {
    const found = await readPackage(path.join(dir, "node_modules", name));
    if (found?.name === name) return found;
  }
  return undefined;
}

/** The `@cloudhal/*` names installed in `node_modules/` of the project or a directory above it. */
async function cloudhalNames(projectDir: string): Promise<string[]> {
  const names = new Set<string>();
  for (const dir of ancestors(projectDir)) {
    const scope = path.join(dir, "node_modules", CLOUDHAL_SCOPE);
    const entries: Dirent[] = await readdir(scope, { withFileTypes: true }).catch(() => []);
    for (const e of entries) if (!e.name.startsWith(".")) names.add(`${CLOUDHAL_SCOPE}/${e.name}`);
  }
  return [...names].sort();
}

/** The installed members of the set, sorted by name. */
export async function installedToolchain(projectDir: string): Promise<InstalledPackage[]> {
  const wanted = [...TOOLCHAIN, ...(await cloudhalNames(projectDir))];
  const found = new Map<string, InstalledPackage>();
  const missing: string[] = [];
  for (const name of wanted) {
    const pkg = await resolveFrom(projectDir, name);
    if (pkg) found.set(name, pkg);
    else missing.push(name);
  }
  // one hop: from the packages found, as they load their own dependencies
  for (const name of missing)
    for (const owner of [...found.values()]) {
      const pkg = await resolveFrom(owner.dir, name);
      if (pkg) {
        found.set(name, pkg);
        break;
      }
    }
  return [...found.values()].sort((a, b) => (a.name < b.name ? -1 : Number(a.name > b.name)));
}

/** Every peer range a member of `set` declares for another member that the other's version misses. */
export function peerViolations(set: readonly InstalledPackage[]): PeerViolation[] {
  const byName = new Map(set.map((p) => [p.name, p]));
  const out: PeerViolation[] = [];
  for (const dependent of set)
    for (const [name, range] of Object.entries(dependent.peerDependencies)) {
      const installed = byName.get(name);
      if (!installed || name === dependent.name) continue;
      if (satisfies(installed.version, range) === false)
        out.push({
          name,
          version: installed.version,
          range,
          by: `${dependent.name}@${dependent.version}`,
        });
    }
  return out.sort((a, b) =>
    a.name !== b.name ? (a.name < b.name ? -1 : 1) : a.by < b.by ? -1 : Number(a.by > b.by),
  );
}
