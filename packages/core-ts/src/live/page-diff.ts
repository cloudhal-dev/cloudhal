/**
 * RFC-0058 §4's difference between two drafts of one page as JSON Patch, by id: the ops that turn
 * `base` into `next`, written so a room can sequence and rebase them like a client's `patch`.
 * Sections and a surface's components are found by id (removed, added, moved), a changed
 * component is written prop by prop, any other changed part of a section key by key. A whole-page
 * save (an old client's REST `PUT`, Build chat's steps) becomes a patch this way, so it lands
 * beside what others changed since its `rev` instead of over it.
 *
 * Only `/title`, `/sections` and `/seo` are patches (`patch_draft`'s paths); a change anywhere
 * else is named in `others`, and a room leaves such a save to the store. A section's block index
 * (`blocks`, `profile`) is the store's, never part of a change. Pure.
 */
import type { Page } from "@cloudhal/core-contracts";
import { canonicalJson } from "../hash.ts";
import type { PatchOp } from "../surfaces/patch/json-patch.ts";

export interface PageDiff {
  ops: PatchOp[];
  /** Top-level keys that differ outside `/title`, `/sections` and `/seo`. */
  others: string[];
}

/** Keys the store keeps (or a client echoes back stale): never a change. */
const STORE_KEYS: ReadonlySet<string> = new Set([
  "schemaVersion",
  "id",
  "siteId",
  "rev",
  "createdAt",
  "updatedAt",
  "hash",
]);
const PATCHED: ReadonlySet<string> = new Set(["title", "sections", "seo"]);
/** A section's block index (RFC-0014 §3), which the store derives. */
const DERIVED: ReadonlySet<string> = new Set(["blocks", "profile"]);

type Json = Record<string, unknown>;

const isRecord = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const same = (a: unknown, b: unknown): boolean => canonicalJson(a) === canonicalJson(b);
const pointerKey = (key: string): string => key.replace(/~/g, "~0").replace(/\//g, "~1");
const idOf = (v: unknown): string => (isRecord(v) && typeof v.id === "string" ? v.id : "");

/** Ids that name each item once; otherwise the list is replaced as a whole. */
function uniqueIds(items: readonly unknown[]): string[] | undefined {
  const ids = items.map(idOf);
  return ids.every((id) => id !== "") && new Set(ids).size === ids.length ? ids : undefined;
}

/** `path` set from `a` to `b` (either may be missing). */
function setOp(out: PatchOp[], path: string, a: unknown, b: unknown): void {
  if (b === undefined) {
    if (a !== undefined) out.push({ op: "remove", path });
  } else if (a === undefined) out.push({ op: "add", path, value: b });
  else if (!same(a, b)) out.push({ op: "replace", path, value: b });
}

/** Key by key, skipping `skip`; `inner` writes the keys it knows finer. */
function objectOps(
  out: PatchOp[],
  path: string,
  pair: { a: Json; b: Json; skip: ReadonlySet<string> },
  inner?: (key: string, path: string, a: unknown, b: unknown) => boolean,
): void {
  const keys = [...new Set([...Object.keys(pair.a), ...Object.keys(pair.b)])].sort();
  for (const key of keys) {
    if (pair.skip.has(key)) continue;
    const at = `${path}/${pointerKey(key)}`;
    const a = pair.a[key];
    const b = pair.b[key];
    if (same(a, b)) continue;
    if (inner?.(key, at, a, b)) continue;
    setOp(out, at, a, b);
  }
}

/**
 * A list of items with ids: removals (last first), then each item of `after` put in place (added,
 * or moved from where it is), then each kept item that changed (`changed`, at its new index).
 */
function listOps(
  out: PatchOp[],
  path: string,
  lists: { before: readonly unknown[]; after: readonly unknown[] },
  changed: (path: string, a: unknown, b: unknown) => void,
): void {
  const { before, after } = lists;
  const ids = uniqueIds(before);
  const next = uniqueIds(after);
  if (!ids || !next) {
    if (!same(before, after)) out.push({ op: "replace", path, value: after });
    return;
  }
  const keep = new Set(next);
  for (let i = ids.length - 1; i >= 0; i--) {
    if (keep.has(ids[i] as string)) continue;
    out.push({ op: "remove", path: `${path}/${i}` });
    ids.splice(i, 1);
  }
  next.forEach((id, j) => {
    const at = ids.indexOf(id);
    if (at === -1) {
      out.push({ op: "add", path: `${path}/${j}`, value: after[j] });
      ids.splice(j, 0, id);
    } else if (at !== j) {
      out.push({ op: "move", from: `${path}/${at}`, path: `${path}/${j}` });
      ids.splice(at, 1);
      ids.splice(j, 0, id);
    }
  });
  const old = new Map(before.map((item) => [idOf(item), item] as const));
  next.forEach((id, j) => {
    const a = old.get(id);
    if (a !== undefined && !same(a, after[j])) changed(`${path}/${j}`, a, after[j]);
  });
}

/** A component: replaced when its type changed, else key by key and its props one by one. */
function componentOps(out: PatchOp[], path: string, a: unknown, b: unknown): void {
  if (!isRecord(a) || !isRecord(b) || a.component !== b.component) {
    out.push({ op: "replace", path, value: b });
    return;
  }
  objectOps(out, path, { a, b, skip: new Set(["id"]) }, (key, at, x, y) => {
    if (key !== "props" || !isRecord(x) || !isRecord(y)) return false;
    objectOps(out, at, { a: x, b: y, skip: new Set() });
    return true;
  });
}

/** A section: replaced when its kind changed, else key by key and a surface's components by id. */
function sectionOps(out: PatchOp[], path: string, a: unknown, b: unknown): void {
  if (!isRecord(a) || !isRecord(b) || a.kind !== b.kind) {
    out.push({ op: "replace", path, value: b });
    return;
  }
  const skip = new Set(["id", ...DERIVED]);
  objectOps(out, path, { a, b, skip }, (key, at, x, y) => {
    if (key !== "components" || !Array.isArray(x) || !Array.isArray(y)) return false;
    listOps(out, at, { before: x, after: y }, (p, c, d) => componentOps(out, p, c, d));
    return true;
  });
}

/** The ops from `base` to `next` (see the module comment). */
export function pageDiff(base: Page, next: Page): PageDiff {
  const a = base as unknown as Json;
  const b = next as unknown as Json;
  const ops: PatchOp[] = [];
  setOp(ops, "/title", a.title, b.title);
  listOps(
    ops,
    "/sections",
    {
      before: Array.isArray(a.sections) ? a.sections : [],
      after: Array.isArray(b.sections) ? b.sections : [],
    },
    (p, x, y) => sectionOps(ops, p, x, y),
  );
  setOp(ops, "/seo", a.seo, b.seo);
  const others = [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((k) => !STORE_KEYS.has(k) && !PATCHED.has(k) && !same(a[k], b[k]))
    .sort();
  return { ops, others };
}
