/**
 * The nodes `list_broken_blocks` reads, a page at a time: the site (its footer region), then its
 * pages, then its entries, each by id.
 *
 * - **draft**: the working copy, one `nodes` query per page (plus a count).
 * - **published**: the nodes of the site's published snapshot. A node whose live hash is the
 *   draft's is read from `nodes` (one query per 90 ids, D1's bound-parameter limit); the others
 *   from the blob store, a few at a time.
 *
 * Paging is by node, not by row: a page of nodes may hold any number of broken blocks. The cursor
 * is an opaque offset (`b:<n>`, base64), as `list_entries` pages.
 */
import type { NodeRef } from "@cloudhal/core-contracts";
import { BLOB_CONCURRENCY, eachLimited } from "../concurrency.ts";
import { InvariantError } from "../errors.ts";
import type { SiteGraphStore } from "../store.ts";
import type { BrokenNodeKind } from "./judge.ts";

export type BrokenBlocksState = "draft" | "published";

/** One node as read: its kind and body. */
export interface ReadNode {
  readonly id: string;
  readonly kind: BrokenNodeKind;
  readonly body: unknown;
}

export interface NodePage {
  readonly nodes: readonly ReadNode[];
  /** Nodes of these kinds in the state read. */
  readonly total: number;
}

const KINDS: readonly BrokenNodeKind[] = ["site", "page", "contentEntry"];
const RANK: Record<string, number> = { site: 0, page: 1, contentEntry: 2 };
/** D1 binds at most 100 parameters per statement. */
const IDS_PER_QUERY = 90;

export const encodeCursor = (offset: number): string => btoa(`b:${offset}`).replace(/=+$/, "");

/** The offset a cursor names; a cursor this list did not return is `invalid_query`. */
export function decodeCursor(raw: string | undefined): number {
  if (raw === undefined) return 0;
  let text = "";
  try {
    text = raw.length <= 32 ? atob(raw) : "";
  } catch {
    // refused below
  }
  const m = /^b:(\d{1,9})$/.exec(text);
  if (!m)
    throw new InvariantError("invalid_query", "cursor: not a cursor this list returned", {
      issues: [
        { path: "cursor", code: "invalid_query", message: "not a cursor this list returned" },
      ],
    });
  return Number(m[1]);
}

const kindsIn = KINDS.map(() => "?").join(", ");
const ORDER = "CASE kind WHEN 'site' THEN 0 WHEN 'page' THEN 1 ELSE 2 END, id";

type Row = { id: string; kind: BrokenNodeKind; body: string };

/** One page of the working copy (`ids`: those nodes only). */
async function draftPage(
  store: SiteGraphStore,
  siteId: string,
  at: { offset: number; limit: number; ids?: readonly string[] | undefined },
): Promise<NodePage> {
  if (at.ids) {
    const rows = await byIds(store, siteId, at.ids);
    return { nodes: rows.map(parse), total: rows.length };
  }
  const count = await store.sql.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM nodes WHERE site_id = ? AND kind IN (${kindsIn})`,
    [siteId, ...KINDS],
  );
  const rows = await store.sql.all<Row>(
    `SELECT id, kind, body FROM nodes WHERE site_id = ? AND kind IN (${kindsIn})
       ORDER BY ${ORDER} LIMIT ? OFFSET ?`,
    [siteId, ...KINDS, at.limit, at.offset],
  );
  return { nodes: rows.map(parse), total: Number(count?.n ?? 0) };
}

const parse = (r: Row): ReadNode => ({ id: r.id, kind: r.kind, body: JSON.parse(r.body) });

async function byIds(
  store: SiteGraphStore,
  siteId: string,
  ids: readonly string[],
  withHash = false,
): Promise<(Row & { hash?: string })[]> {
  const out: (Row & { hash?: string })[] = [];
  for (let i = 0; i < ids.length; i += IDS_PER_QUERY) {
    const chunk = ids.slice(i, i + IDS_PER_QUERY);
    const marks = chunk.map(() => "?").join(", ");
    out.push(
      ...(await store.sql.all<Row & { hash?: string }>(
        `SELECT id, kind, body${withHash ? ", hash" : ""} FROM nodes
           WHERE site_id = ? AND kind IN (${kindsIn}) AND id IN (${marks}) ORDER BY ${ORDER}`,
        [siteId, ...KINDS, ...chunk],
      )),
    );
  }
  return out.sort((a, b) => (RANK[a.kind] ?? 3) - (RANK[b.kind] ?? 3) || a.id.localeCompare(b.id));
}

/** One page of the published snapshot (`ids`: those nodes only). */
async function publishedPage(
  store: SiteGraphStore,
  siteId: string,
  at: { offset: number; limit: number; ids?: readonly string[] | undefined },
): Promise<NodePage> {
  const site = await store.getSite(siteId);
  // Only the kinds that carry blocks, and only the asked ids (RFC-0059 §1.5).
  const live = site?.publishedSnapshotId
    ? await store.snapshotRefs.refs(site.publishedSnapshotId, {
        kinds: ["site", "page", "contentEntry"],
        ...(at.ids ? { ids: at.ids } : {}),
      })
    : undefined;
  if (!live) return { nodes: [], total: 0 };
  const wanted = at.ids ? new Set(at.ids) : undefined;
  const refs = live
    .filter((n) => RANK[n.kind] !== undefined && (!wanted || wanted.has(n.id)))
    .sort((a, b) => (RANK[a.kind] ?? 3) - (RANK[b.kind] ?? 3) || a.id.localeCompare(b.id));
  const slice = wanted ? refs : refs.slice(at.offset, at.offset + at.limit);
  const drafts = new Map(
    (
      await byIds(
        store,
        siteId,
        slice.map((r) => r.id),
        true,
      )
    ).map((r) => [r.id, r]),
  );
  const nodes: ReadNode[] = new Array(slice.length);
  const fromBlobs: [number, NodeRef][] = [];
  slice.forEach((ref, i) => {
    const d = drafts.get(ref.id);
    if (d && d.hash === ref.hash) nodes[i] = parse(d);
    else fromBlobs.push([i, ref]);
  });
  await eachLimited(fromBlobs, BLOB_CONCURRENCY, async ([i, ref]) => {
    nodes[i] = {
      id: ref.id,
      kind: ref.kind as BrokenNodeKind,
      body: await store.readSnapshotNode(ref, siteId),
    };
  });
  return { nodes, total: refs.length };
}

/** One page of nodes in `state`. */
export function readNodes(
  store: SiteGraphStore,
  siteId: string,
  state: BrokenBlocksState,
  at: { offset: number; limit: number; ids?: readonly string[] | undefined },
): Promise<NodePage> {
  return state === "published" ? publishedPage(store, siteId, at) : draftPage(store, siteId, at);
}
