/**
 * Writes the CLI's starter index (RFC-0049 §3): `packages/cli/src/project-guide/starter-index.json`.
 *
 *   node scripts/starter-index.ts --backfill   # rebuild it from every release tag
 *   node scripts/starter-index.ts --update     # add packages/cli's version from the working tree
 *
 * A release's files are the git-tracked files under `starters/<name>` at its tag (for `--update`,
 * the files `cloudhal init` would copy from the working tree), minus `STARTER_SKIP` basenames.
 * Each content's hash is SHA-256 over its bytes with CRLF as LF. Zones and hooks come from
 * `packages/cli/src/project-guide/zones.ts`; a shipped path without a rule fails the run, so a
 * person classifies it. Prereleases are left out. `--update` runs in the release `version-script`,
 * so the index changes in the "version packages" commit.
 *
 * Release tags: `@cloudhal/cli@<x.y.z>` (0.1.0–0.3.3) and `v<x.y.z>` (0.3.4 on); a tag with any
 * suffix (a prerelease, a dry run) is skipped, and each tag's `packages/cli/package.json` version
 * must equal the tag's.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { contentHash, type StarterIndex } from "../packages/cli/src/project-guide/starter-index.ts";
import { ruleFor, type Zone } from "../packages/cli/src/project-guide/zones.ts";
import { STARTER_SKIP } from "../packages/cli/src/starter-files.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const INDEX_FILE = path.join(ROOT, "packages/cli/src/project-guide/starter-index.json");
const STARTERS = ["blog"];
/** x.y.z only: a prerelease or build suffix is no release. */
const RELEASE = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

type Hashes = Map<string, Set<string>>; // hash → versions
interface Collected {
  versions: Set<string>;
  files: Map<string, Hashes>;
}

const git = (args: string[]) =>
  execFileSync("git", args, { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 });
const gitText = (args: string[]) =>
  execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

/** Compares two x.y.z versions. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
}

/** The release version a tag names, or `undefined` for any other tag. */
export function tagVersion(tag: string): string | undefined {
  const v = tag.startsWith("@cloudhal/cli@")
    ? tag.slice("@cloudhal/cli@".length)
    : tag.startsWith("v")
      ? tag.slice(1)
      : undefined;
  return v !== undefined && v.length <= 32 && RELEASE.test(v) ? v : undefined;
}

/** True when no segment of `rel` is a `STARTER_SKIP` basename. */
function shipped(rel: string): boolean {
  return !rel.split("/").some((part) => STARTER_SKIP.has(part));
}

function addHash(c: Collected, rel: string, hash: string, version: string): void {
  const hashes = c.files.get(rel) ?? new Map<string, Set<string>>();
  c.files.set(rel, hashes);
  const versions = hashes.get(hash) ?? new Set<string>();
  hashes.set(hash, versions);
  versions.add(version);
}

/** The starter's files at `tag`: path → content hash (cached by blob id). */
function filesAtTag(tag: string, starter: string, blobs: Map<string, string>): Map<string, string> {
  const prefix = `starters/${starter}/`;
  const out = new Map<string, string>();
  for (const line of gitText(["ls-tree", "-r", "-z", tag, "--", prefix]).split("\0")) {
    if (!line) continue;
    const tab = line.indexOf("\t");
    const [, type, blob] = line.slice(0, tab).split(" ");
    const rel = line.slice(tab + 1).slice(prefix.length);
    if (type !== "blob" || !blob || !shipped(rel)) continue;
    const hash = blobs.get(blob) ?? contentHash(git(["cat-file", "blob", blob]));
    blobs.set(blob, hash);
    out.set(rel, hash);
  }
  return out;
}

/** The starter's files `cloudhal init` copies from the working tree: path → content hash. */
function filesInWorkingTree(starter: string): Map<string, string> {
  const dir = path.join(ROOT, "starters", starter);
  const listed = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "."],
    { cwd: dir, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  const out = new Map<string, string>();
  for (const rel of listed.split("\0").sort()) {
    if (!rel || !shipped(rel)) continue;
    out.set(rel, contentHash(readFileSync(path.join(dir, rel))));
  }
  return out;
}

/** Every release tag, oldest first, with its version; mismatches and duplicates are listed. */
export function releaseTags(): { tags: [tag: string, version: string][]; problems: string[] } {
  const problems: string[] = [];
  const byVersion = new Map<string, string>();
  const all = gitText(["tag", "-l", "@cloudhal/cli@*", "v*"]).split("\n").filter(Boolean);
  for (const tag of all) {
    const version = tagVersion(tag);
    if (!version) {
      console.log(`skipped ${tag} (not a release tag)`);
      continue;
    }
    const pkg = JSON.parse(gitText(["show", `${tag}:packages/cli/package.json`])) as {
      version?: string;
    };
    if (pkg.version !== version)
      problems.push(`${tag}: packages/cli/package.json says ${pkg.version ?? "nothing"}`);
    const other = byVersion.get(version);
    if (other) problems.push(`${tag} and ${other} both name ${version}`);
    else byVersion.set(version, tag);
  }
  const tags = [...byVersion].map(([v, t]): [string, string] => [t, v]);
  tags.sort((a, b) => compareVersions(a[1], b[1]));
  return { tags, problems };
}

function fromIndex(index: StarterIndex | undefined, starter: string): Collected {
  const entry = index?.starters[starter];
  const c: Collected = { versions: new Set(entry?.versions ?? []), files: new Map() };
  for (const [rel, file] of Object.entries(entry?.files ?? {}))
    for (const [hash, versions] of Object.entries(file.sha256))
      for (const v of versions) addHash(c, rel, hash, v);
  return c;
}

function dropVersion(c: Collected, version: string): void {
  c.versions.delete(version);
  for (const [rel, hashes] of c.files) {
    for (const [hash, versions] of hashes) {
      versions.delete(version);
      if (versions.size === 0) hashes.delete(hash);
    }
    if (hashes.size === 0) c.files.delete(rel);
  }
}

function addRelease(c: Collected, version: string, files: Map<string, string>): void {
  dropVersion(c, version);
  c.versions.add(version);
  for (const [rel, hash] of files) addHash(c, rel, hash, version);
}

/** The JSON entry of one starter; throws listing every path without a zone rule. */
function serialise(c: Collected, starter: string) {
  const byVersion = (a: string, b: string) => compareVersions(a, b);
  const unclassified: string[] = [];
  const files: Record<string, { zone: Zone; hook?: string; sha256: Record<string, string[]> }> = {};
  for (const rel of [...c.files.keys()].sort()) {
    const rule = ruleFor(rel);
    if (!rule) {
      unclassified.push(rel);
      continue;
    }
    const hashes = [...(c.files.get(rel) ?? [])].map(([h, vs]) => [h, [...vs].sort(byVersion)]);
    // oldest content first
    hashes.sort((a, b) => byVersion(a[1]?.[0] as string, b[1]?.[0] as string));
    files[rel] = {
      zone: rule.zone,
      ...(rule.hook ? { hook: rule.hook } : {}),
      sha256: Object.fromEntries(hashes),
    };
  }
  if (unclassified.length)
    throw new Error(
      `starters/${starter}: no zone rule for ${unclassified.join(", ")}; classify each in packages/cli/src/project-guide/zones.ts`,
    );
  return { versions: [...c.versions].sort(byVersion), files };
}

function readIndex(): StarterIndex | undefined {
  try {
    return JSON.parse(readFileSync(INDEX_FILE, "utf8")) as StarterIndex;
  } catch {
    return undefined;
  }
}

/** JSON with objects one key a line and arrays (of versions) on one line: a reviewable diff. */
export function stringifyIndex(value: unknown, indent = ""): string {
  if (Array.isArray(value) || value === null || typeof value !== "object")
    return JSON.stringify(value);
  const entries = Object.entries(value);
  if (!entries.length) return "{}";
  const inner = `${indent}  `;
  const lines = entries.map(
    ([k, v]) => `${inner}${JSON.stringify(k)}: ${stringifyIndex(v, inner)}`,
  );
  return `{\n${lines.join(",\n")}\n${indent}}`;
}

function write(collected: Map<string, Collected>): void {
  const starters = Object.fromEntries(
    [...collected].map(([name, c]) => [name, serialise(c, name)]),
  );
  writeFileSync(INDEX_FILE, `${stringifyIndex({ schemaVersion: 1, starters })}\n`);
  for (const [name, s] of Object.entries(starters))
    console.log(
      `starters/${name}: ${Object.keys(s.files).length} paths, ${s.versions.length} versions (${s.versions[0]}–${s.versions.at(-1)})`,
    );
}

function backfill(): number {
  const { tags, problems } = releaseTags();
  const blobs = new Map<string, string>();
  const collected = new Map<string, Collected>();
  for (const starter of STARTERS) {
    const c: Collected = { versions: new Set(), files: new Map() };
    for (const [tag, version] of tags) addRelease(c, version, filesAtTag(tag, starter, blobs));
    collected.set(starter, c);
  }
  for (const p of problems) console.error(`tag mismatch: ${p}`);
  if (problems.length) return 1;
  write(collected);
  return 0;
}

function update(): number {
  const pkg = JSON.parse(readFileSync(path.join(ROOT, "packages/cli/package.json"), "utf8")) as {
    version: string;
  };
  if (!RELEASE.test(pkg.version)) {
    console.log(`@cloudhal/cli ${pkg.version} is a prerelease: the index is left as it is`);
    return 0;
  }
  const index = readIndex();
  const collected = new Map<string, Collected>();
  for (const starter of STARTERS) {
    const c = fromIndex(index, starter);
    addRelease(c, pkg.version, filesInWorkingTree(starter));
    collected.set(starter, c);
  }
  write(collected);
  return 0;
}

if (import.meta.main) {
  const mode = process.argv[2];
  if (mode !== "--backfill" && mode !== "--update") {
    console.error("usage: node scripts/starter-index.ts --backfill | --update");
    process.exit(2);
  }
  process.exitCode = mode === "--backfill" ? backfill() : update();
}
