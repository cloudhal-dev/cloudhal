/**
 * The starter index of RFC-0049 §3 (`starter-index.json`, CLI data written by
 * `scripts/starter-index.ts`): for each starter, the released versions and every file any of them
 * shipped, with its zone, its hook and the SHA-256 of each released content (bytes with CRLF as
 * LF). It answers offline which zone a path is in, whether a platform file is an unedited copy,
 * which hook replaces an edit, and which release a project best matches.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DATA_PREFIXES,
  GENERATED_PATHS,
  GENERATED_PREFIXES,
  isIgnored,
  MERGED_PATHS,
  ZONES,
  type Zone,
} from "./zones.ts";

export interface IndexedFile {
  readonly zone: Zone;
  /** Platform files only: what to use instead of editing the file. */
  readonly hook?: string;
  /** Content hash → the released versions that shipped it, oldest first. */
  readonly sha256: Readonly<Record<string, readonly string[]>>;
}

export interface IndexedStarter {
  /** Every released version, oldest first. */
  readonly versions: readonly string[];
  readonly files: Readonly<Record<string, IndexedFile>>;
}

export interface StarterIndex {
  readonly schemaVersion: 1;
  readonly starters: Readonly<Record<string, IndexedStarter>>;
}

export const DEFAULT_STARTER = "blog";
const INDEX_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "starter-index.json");

let cached: StarterIndex | undefined;

/** The index shipped with this CLI (read once). */
export function starterIndex(): StarterIndex {
  if (cached) return cached;
  const doc = JSON.parse(readFileSync(INDEX_FILE, "utf8")) as StarterIndex;
  if (doc?.schemaVersion !== 1 || typeof doc.starters !== "object" || doc.starters === null)
    throw new Error("starter-index.json: unknown format");
  cached = doc;
  return doc;
}

function starterEntry(starter: string): IndexedStarter | undefined {
  const { starters } = starterIndex();
  return Object.hasOwn(starters, starter) ? starters[starter] : undefined;
}

function indexed(p: string, starter: string): IndexedFile | undefined {
  const files = starterEntry(starter)?.files;
  return files && Object.hasOwn(files, p) ? files[p] : undefined;
}

/** The bytes with every CRLF as LF, as the theme check compares them. */
export function normaliseLineEndings(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length);
  let n = 0;
  for (let i = 0; i < bytes.length; i++)
    if (!(bytes[i] === 0x0d && bytes[i + 1] === 0x0a)) out[n++] = bytes[i] as number;
  return out.subarray(0, n);
}

/** The index's content hash: SHA-256 hex over the bytes with CRLF as LF. */
export function contentHash(bytes: Uint8Array): string {
  return createHash("sha256").update(normaliseLineEndings(bytes)).digest("hex");
}

const under = (p: string, prefixes: readonly string[]) => prefixes.some((x) => p.startsWith(x));

/**
 * The zone of a project-relative path (`/` separators); `undefined` for build output, `.git/` and
 * OS metadata, which are in no zone. A released path takes the index's zone; any other path is
 * merged, generated or data by the fixed rules, else the owner's (`user`).
 */
export function zoneOf(p: string, starter: string = DEFAULT_STARTER): Zone | undefined {
  if (isIgnored(p)) return undefined;
  if (under(p, DATA_PREFIXES)) return "data";
  if (GENERATED_PATHS.has(p) || under(p, GENERATED_PREFIXES)) return "generated";
  if (MERGED_PATHS.has(p)) return "merged";
  const zone = indexed(p, starter)?.zone;
  return zone && (ZONES as readonly string[]).includes(zone) ? zone : "user";
}

/** The hook to use instead of editing `p`, for a released platform path. */
export function hookFor(p: string, starter: string = DEFAULT_STARTER): string | undefined {
  const file = indexed(p, starter);
  return file?.zone === "platform" ? file.hook : undefined;
}

/** True when `p` is a released platform path and `bytes` are one of its released contents. */
export function isUneditedPlatform(
  p: string,
  bytes: Uint8Array,
  starter: string = DEFAULT_STARTER,
): boolean {
  const file = indexed(p, starter);
  return file?.zone === "platform" && Object.hasOwn(file.sha256, contentHash(bytes));
}

/** The released versions (oldest first) that shipped exactly `bytes` at `p`; empty for none. */
export function releasesOf(
  p: string,
  bytes: Uint8Array,
  starter: string = DEFAULT_STARTER,
): readonly string[] {
  const file = indexed(p, starter);
  const hash = contentHash(bytes);
  return (file && Object.hasOwn(file.sha256, hash) ? file.sha256[hash] : undefined) ?? [];
}

export interface ReleaseMatch {
  readonly version: string;
  /** Project files whose content is this release's. */
  readonly matched: number;
  /** Files this release shipped. */
  readonly shipped: number;
}

/**
 * The release whose files the project's files (path → `contentHash`) match most; among equal
 * matches the newest. `undefined` when no file matches any release.
 */
export function bestMatchingRelease(
  files: ReadonlyMap<string, string>,
  starter: string = DEFAULT_STARTER,
): ReleaseMatch | undefined {
  const entry = starterEntry(starter);
  if (!entry) return undefined;
  const matched = new Map<string, number>();
  const shipped = new Map<string, number>();
  for (const [p, file] of Object.entries(entry.files)) {
    const hash = files.get(p);
    for (const [h, versions] of Object.entries(file.sha256))
      for (const v of versions) {
        shipped.set(v, (shipped.get(v) ?? 0) + 1);
        if (h === hash) matched.set(v, (matched.get(v) ?? 0) + 1);
      }
  }
  let best: ReleaseMatch | undefined;
  for (const version of entry.versions) {
    const m = matched.get(version) ?? 0;
    // versions are oldest first, so `>=` keeps the newest of equal matches
    if (m > 0 && (!best || m >= best.matched))
      best = { version, matched: m, shipped: shipped.get(version) ?? 0 };
  }
  return best;
}
