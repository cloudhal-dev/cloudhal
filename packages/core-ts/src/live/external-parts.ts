/**
 * RFC-0058 §5's parts of a node a write changed, for a write that did not go through the room:
 * what the room's `changed {changed[]}` frame locates, and whether such a write touches what the
 * room holds unflushed (then the room checkpoints first and the write gets the usual 409).
 *
 * - **Locators** (`changedParts`): a live field (`title`, `summary`, `fields.<key>`, `seo.<key>`)
 *   by `field`; a body block of an entry by `block` (by id, from the store's block index; the
 *   whole `body` when either side has no index); a page's sections and components by `pointer`
 *   (`/sections/<i>` or `/sections/<i>/components/<j>`, at their place in the new page); any
 *   other top-level key by `field`. More than `FRAME_ITEMS`, or nothing told apart, is the node.
 * - **Touching** (`touchesUnflushed`): by id, never by index (the two sides' indexes differ): the
 *   page sections, the entry body blocks and the other non-field keys both sides changed since the
 *   room's last checkpoint. Live fields never count: they merge (`FieldRegister.mergeExternal`).
 *
 * Pure.
 */
import type { ContentEntry, LiveLocator, Page } from "@cloudhal/core-contracts";
import { canonicalJson } from "../hash.ts";
import { liveFieldsOf } from "./field-values.ts";
import { FRAME_ITEMS } from "./limits.ts";
import { pageDiff } from "./page-diff.ts";

type Node = Page | ContentEntry;
type At = Pick<LiveLocator, "siteId" | "node">;
type Json = Record<string, unknown>;

/** Keys the store keeps, or a field locator already names. */
const SKIPPED: ReadonlySet<string> = new Set([
  "schemaVersion",
  "id",
  "siteId",
  "rev",
  "createdAt",
  "updatedAt",
  "hash",
  "title",
  "summary",
  "fields",
  "seo",
  "body",
  "sections",
]);

const same = (a: unknown, b: unknown): boolean => canonicalJson(a) === canonicalJson(b);
const isPage = (node: Node): node is Page => Array.isArray((node as Page).sections);

/** Live fields whose values differ. */
function fieldsChanged(before: Node, after: Node): string[] {
  const a = liveFieldsOf(before);
  const b = liveFieldsOf(after);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((f) => !same(a[f] ?? null, b[f] ?? null))
    .sort();
}

/** Top-level keys other than the store's and the live fields' that differ. */
function othersChanged(before: Node, after: Node): string[] {
  const a = before as unknown as Json;
  const b = after as unknown as Json;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((k) => !SKIPPED.has(k) && !same(a[k], b[k]))
    .sort();
}

/** Ids of an entry body's blocks that differ (added, removed or changed); `undefined`: no index. */
function blocksChanged(before: ContentEntry, after: ContentEntry): string[] | undefined {
  if (before.body.value === after.body.value && before.body.format === after.body.format) return [];
  const a = before.body.blocks;
  const b = after.body.blocks;
  if (!a || !b) return undefined;
  const hashes = new Map(a.map((x) => [x.id, x.hash] as const));
  const out = new Set<string>();
  for (const x of b) if (hashes.get(x.id) !== x.hash) out.add(x.id);
  const kept = new Set(b.map((x) => x.id));
  for (const x of a) if (!kept.has(x.id)) out.add(x.id);
  return [...out].sort();
}

/** A page op's place, cut to its section or component. */
function partOf(path: string): string | undefined {
  const segments = path.split("/").slice(1);
  if (segments[0] !== "sections" || segments[1] === undefined) return undefined;
  if (segments[2] === "components" && segments[3] !== undefined)
    return `/sections/${segments[1]}/components/${segments[3]}`;
  return `/sections/${segments[1]}`;
}

/** Ids of a page's sections that differ (added, removed or changed). */
function sectionsChanged(before: Page, after: Page): Set<string> {
  const old = new Map(before.sections.map((s) => [s.id, s] as const));
  const out = new Set<string>();
  for (const s of after.sections) {
    const was = old.get(s.id);
    if (!was || !same(withoutIndex(was), withoutIndex(s))) out.add(s.id);
    old.delete(s.id);
  }
  for (const id of old.keys()) out.add(id);
  return out;
}

/** A section without its store-derived block index (RFC-0014 §3). */
function withoutIndex(section: Page["sections"][number]): unknown {
  const {
    blocks: _b,
    profile: _p,
    ...rest
  } = section as typeof section & {
    blocks?: unknown;
    profile?: unknown;
  };
  return rest;
}

/** The locators of what changed from `before` to `after` (see the module comment). */
export function changedParts(at: At, before: Node, after: Node): LiveLocator[] {
  const base = { siteId: at.siteId, node: { kind: at.node.kind, id: at.node.id } };
  const out: LiveLocator[] = fieldsChanged(before, after).map((field) => ({ ...base, field }));
  if (isPage(before) && isPage(after)) {
    const parts = new Set<string>();
    for (const op of pageDiff(before, after).ops) {
      const part = partOf(op.path);
      if (part) parts.add(part);
    }
    for (const pointer of [...parts].sort()) out.push({ ...base, pointer });
  } else if (!isPage(before) && !isPage(after)) {
    const blocks = blocksChanged(before, after);
    if (blocks === undefined) out.push({ ...base, field: "body" });
    else for (const block of blocks) out.push({ ...base, field: "body", block });
  }
  for (const field of othersChanged(before, after)) out.push({ ...base, field });
  return out.length > 0 && out.length <= FRAME_ITEMS ? out : [base];
}

/**
 * Whether an outside write (`base` → `outside`) touches what the room changed and has not stored
 * (`base` → `room`): see the module comment.
 */
export function touchesUnflushed(base: Node, room: Node, outside: Node): boolean {
  const others = new Set(othersChanged(base, room));
  if (othersChanged(base, outside).some((k) => others.has(k))) return true;
  if (isPage(base) && isPage(room) && isPage(outside)) {
    const ours = sectionsChanged(base, room);
    for (const id of sectionsChanged(base, outside)) if (ours.has(id)) return true;
    return false;
  }
  if (isPage(base) || isPage(room) || isPage(outside)) return true;
  const ours = blocksChanged(base, room);
  const theirs = blocksChanged(base, outside);
  if (ours === undefined || theirs === undefined)
    return (ours?.length ?? 1) > 0 && (theirs?.length ?? 1) > 0;
  const mine = new Set(ours);
  return theirs.some((id) => mine.has(id));
}
