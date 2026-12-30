/** Shared by the suites of a site read in pages (RFC-0063 §2, #979). */
import type { Redirect } from "@cloudhal/core-contracts";
import type { BlobStore, SqlDriver, SqlStatement, SqlValue } from "@cloudhal/storage";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import type { PageLimits, PullPagesOptions, SitePages } from "../src/export-pages/index.ts";
import { pullPages, sitePages } from "../src/export-pages/index.ts";
import { canonicalJson, nodeHash } from "../src/hash.ts";
import { nodeBodyKey } from "../src/node-bodies.ts";
import { SiteGraphStore } from "../src/store.ts";
import { exportSite, importSite, type NodeRow, type StoragePair } from "../src/sync.ts";

/** Small enough that a starter site takes many pages of every kind. */
export const SMALL: PageLimits = { bytes: 6_000, rows: 5, refs: 7 };

/** A local project's store: the target of a pull. */
export async function localStore() {
  const sql = await BetterSqlite3Driver.open(":memory:");
  const blobs = new MemoryBlobStore();
  const store = new SiteGraphStore({ sql, blobs });
  await store.init();
  return { sql, blobs, store };
}

/** Everything of a site an import writes, without what names the import itself. */
export async function contentOf(to: StoragePair, siteId: string) {
  const all = (sql: string) => to.sql.all(sql, [siteId]);
  return {
    nodes: await all(
      "SELECT id, kind, key, rev, hash, body, created_at, updated_at FROM nodes WHERE site_id = ? ORDER BY id",
    ),
    projects: await to.sql.all("SELECT * FROM projects ORDER BY id"),
    snapshots: await all(
      "SELECT id, parent_id, site_rev, body, created_at, root, tree, node_count, body_bytes, published FROM snapshots WHERE site_id = ? ORDER BY created_at, id",
    ),
    buckets: await all("SELECT hash, body FROM snapshot_buckets WHERE site_id = ? ORDER BY hash"),
    history: await all(
      "SELECT node_id, snapshot_id, kind, change, rev, hash FROM node_history WHERE site_id = ? ORDER BY snapshot_id, node_id",
    ),
    media: await all(
      "SELECT sha256, bytes, media_type, state, purge_reason, purge_legal, purged_by, purged_at FROM media_blobs WHERE site_id = ? ORDER BY sha256",
    ),
    bodies: await to.blobs.list(`nodes/${siteId}/`),
  };
}

/** `pull` as today's CLI does it, one bundle, into a fresh store: what the pages must match. */
export async function bundleCopy(from: StoragePair, siteId: string) {
  const to = await localStore();
  const bundle = await exportSite(from, siteId, { format: "cloudhal.site-bundle@2" });
  await putMedia(to, siteId, bundle.media ?? []);
  await importSite(to, bundle, { history: "source", fieldTypes: to.store.fieldTypes });
  return to;
}

/** The media a bundle lists, as empty files of the right size. */
export async function putMedia(
  to: StoragePair,
  siteId: string,
  media: readonly { sha256: string; bytes: number }[],
) {
  for (const m of media) await to.blobs.put(`media/${siteId}/${m.sha256}`, new Uint8Array(m.bytes));
}

export function pull(
  to: Awaited<ReturnType<typeof localStore>>,
  pages: SitePages,
  options: Partial<PullPagesOptions> & { siteId: string },
) {
  return pullPages(to, pages, {
    objects: SMALL.rows,
    history: "source",
    fieldTypes: to.store.fieldTypes,
    copyMedia: (media) => putMedia(to, options.siteId, media),
    ...options,
  });
}

export type PageCall = keyof SitePages;

/** `pages` with `before` run ahead of every call, told its name and how often it was made. */
export function hooked(
  pages: SitePages,
  before: (call: PageCall, n: number) => unknown,
): SitePages & { readonly calls: Record<PageCall, number> } {
  const calls = { head: 0, nodes: 0, refs: 0, snapshots: 0, objects: 0, ledger: 0 };
  const on =
    <A extends unknown[], R>(name: PageCall, call: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      calls[name]++;
      await before(name, calls[name]);
      return call(...args);
    };
  return {
    calls,
    head: on("head", pages.head),
    nodes: on("nodes", pages.nodes),
    refs: on("refs", pages.refs),
    snapshots: on("snapshots", pages.snapshots),
    objects: on("objects", pages.objects),
    ledger: on("ledger", pages.ledger),
  };
}

export interface RequestCost {
  calls: number;
  /** Bytes of the largest answer of one query. */
  largest: number;
  /** Bytes read by the whole request: nothing of them is let go before it answers. */
  held: number;
}

const sizeOf = (value: unknown): number =>
  value === undefined || value === null
    ? 0
    : typeof value === "string"
      ? new TextEncoder().encode(value).byteLength
      : typeof value === "object"
        ? Object.values(value).reduce((n: number, v) => n + sizeOf(v), 0)
        : 8;

/** `from`, adding what each call costs to `cost()`. */
export function counted(from: StoragePair, cost: () => RequestCost): StoragePair {
  const count = <T>(value: T, bytes = sizeOf(value), query = true): T => {
    const c = cost();
    c.calls++;
    if (query) c.largest = Math.max(c.largest, bytes);
    c.held += bytes;
    return value;
  };
  const { sql, blobs } = from;
  const db: SqlDriver = {
    name: sql.name,
    get: async <T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) =>
      count(await sql.get<T>(q, p)),
    all: async <T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) =>
      count(await sql.all<T>(q, p)),
    run: async (q, p) => count(await sql.run(q, p)),
    batch: async (s: readonly SqlStatement[]) => count(await sql.batch(s)),
    exec: (q) => sql.exec(q),
    close: async () => {},
  };
  const store: BlobStore = {
    name: blobs.name,
    get: async (key) => {
      const bytes = await blobs.get(key);
      return count(bytes, bytes?.byteLength ?? 0, false);
    },
    head: async (key) => count(await blobs.head(key), 0, false),
    put: (key, data, options) => blobs.put(key, data, options),
    delete: (key) => blobs.delete(key),
    list: (prefix) => blobs.list(prefix),
  };
  return { sql: db, blobs: store };
}

/** `sitePages` with the largest cost of one request, of each kind. */
export function measuredPages(from: StoragePair, siteId: string, limits: PageLimits) {
  let now: RequestCost = { calls: 0, largest: 0, held: 0 };
  const pages = sitePages(
    counted(from, () => now),
    siteId,
    { limits },
  );
  const max = {} as Record<PageCall, RequestCost>;
  let requests = 0;
  const on =
    <A extends unknown[], R>(name: PageCall, call: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      requests++;
      now = { calls: 0, largest: 0, held: 0 };
      const answer = await call(...args);
      const most = max[name] ?? { calls: 0, largest: 0, held: 0 };
      max[name] = {
        calls: Math.max(most.calls, now.calls),
        largest: Math.max(most.largest, now.largest),
        held: Math.max(most.held, now.held),
      };
      return answer;
    };
  const watched: SitePages = {
    head: on("head", pages.head),
    nodes: on("nodes", pages.nodes),
    refs: on("refs", pages.refs),
    snapshots: on("snapshots", pages.snapshots),
    objects: on("objects", pages.objects),
    ledger: on("ledger", pages.ledger),
  };
  return { pages: watched, max, requests: () => requests };
}

/** A redirect row as the store would write it; `pad` makes it larger. */
export async function redirectRow(
  siteId: string,
  i: number,
  o: { pad?: number; at?: string; rev?: number } = {},
): Promise<NodeRow> {
  const at = o.at ?? "2026-12-30T00:00:00.000Z";
  const node = {
    id: `redir_page${String(i).padStart(8, "0")}`,
    schemaVersion: 1,
    siteId,
    rev: o.rev ?? 1,
    from: `/old-${String(i).padStart(6, "0")}${"x".repeat(o.pad ?? 0)}`,
    to: "/about",
    status: 301,
    match: "exact",
    reason: "manual",
    createdAt: at,
    updatedAt: at,
  } as Redirect;
  return {
    id: node.id,
    site_id: siteId,
    kind: "redirect",
    key: node.from,
    rev: node.rev,
    hash: await nodeHash(node),
    body: canonicalJson(node),
    created_at: at,
    updated_at: at,
  };
}

export const putBody = (blobs: BlobStore, row: Pick<NodeRow, "site_id" | "hash" | "body">) =>
  blobs.put(nodeBodyKey(row.site_id, row.hash), new TextEncoder().encode(row.body));
