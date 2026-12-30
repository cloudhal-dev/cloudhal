/**
 * A site written to a deployment in pages (RFC-0063 §3, #986): `cloudhal push`, over whatever
 * `PushTarget` it is given.
 *
 * In order: what the target has (its node refs and its site node), then an import: the media, the
 * bodies and tree records the target lacks, the nodes that differ, the snapshots, the commit. The
 * site changes in the commit or not at all. A push that stopped is run again from the start, and
 * asks first what is there by now, so no object is sent twice.
 *
 * **The nodes are compared once.** An import that ran out (`import_expired`, an hour without a
 * request) is started again by itself, but still against that first reading: what someone edited
 * since is found by the commit and never overwritten. Worker-safe.
 */
import type { SnapshotV1, SnapshotV2 } from "@cloudhal/core-contracts";
import { cursorOf } from "../export-pages/cursor.ts";
import { eachPage } from "../export-pages/marks.ts";
import { PAGE_LIMITS, type PageLimits, type SitePages } from "../export-pages/types.ts";
import { canonicalJson } from "../hash.ts";
import {
  type BucketWrite,
  type LeafRecord,
  TREE_FORMAT,
  type TreeRef,
  utf8Bytes,
} from "../snapshot-tree.ts";
import {
  type BundleMedia,
  type NodeRow,
  type SiteBundleV2,
  type SnapshotTreeRow,
  SyncConflictError,
} from "../sync-bundle.ts";
import { freshRowRefs, type ImportRow, readImportBundle } from "../sync-import-bundle.ts";
import { ImportTrees } from "../sync-import-trees.ts";
import { SiteChangedError } from "../sync-nodes.ts";
import { tooManyNodes } from "./nodes.ts";
import { type NodesToPush, nodesToPush, type TargetNodes } from "./push-nodes.ts";
import { siteContent } from "./site.ts";
import {
  type BodyRow,
  type ImportMode,
  type ImportRequests,
  type ImportResult,
  MAX_STAGED_NODES,
} from "./types.ts";

export interface PushSource {
  /** The site, its `blobs` empty. */
  readonly bundle: SiteBundleV2;
  /** A node body's text; undefined when the source lacks it. */
  readonly body: (hash: string) => Promise<string | undefined>;
}

export interface PushTarget {
  readonly imports: ImportRequests;
  /** The site as it is there; undefined when the target has none. */
  readonly pages: Pick<SitePages, "nodes" | "refs"> | undefined;
  /** Sends the bytes the target lacks of `media`. */
  readonly sendMedia?: ((media: readonly BundleMedia[]) => Promise<void>) | undefined;
}

export interface PushPagesOptions {
  readonly mode?: ImportMode | undefined;
  readonly log?: ((line: string) => void) | undefined;
  /** What one request may hold (the server's limits). */
  readonly limits?: PageLimits | undefined;
  /** The most nodes the target takes in one import. */
  readonly maxNodes?: number | undefined;
}

export interface PushPagesResult extends ImportResult {
  readonly snapshots: number;
  /** Bodies sent. */
  readonly blobs: number;
}

/** How often an import that ran out is started again. */
const MAX_IMPORTS = 3;

const codeOf = (e: unknown) => (e as { code?: unknown } | null)?.code;

/** `items` in requests of at most `limits`; an item larger than that goes alone. */
async function inPages<T>(
  items: Iterable<T> | AsyncIterable<T>,
  limits: PageLimits,
  send: (page: T[]) => Promise<void>,
): Promise<void> {
  let page: T[] = [];
  let bytes = 0;
  for await (const item of items) {
    const size = utf8Bytes(JSON.stringify(item));
    if (page.length > 0 && (page.length === limits.rows || bytes + size > limits.bytes)) {
      await send(page);
      page = [];
      bytes = 0;
    }
    page.push(item);
    bytes += size;
  }
  if (page.length > 0) await send(page);
}

function* chunked<T>(items: readonly T[], size: number): Generator<readonly T[]> {
  for (let i = 0; i < items.length; i += size) yield items.slice(i, i + size);
}

/** The site's node is alone at the front of its kind, so one row after `["site", "", ""]` is it. */
async function siteNode(pages: PushTarget["pages"], siteId: string): Promise<NodeRow | undefined> {
  if (!pages) return undefined;
  const { rows } = await pages.nodes({ after: cursorOf("site", "", ""), limit: 1 });
  return rows.find((r) => r.kind === "site" && r.id === siteId);
}

async function readTarget(pages: PushTarget["pages"], siteId: string): Promise<TargetNodes> {
  const refs = new Map<string, { hash: string }>();
  if (pages)
    await eachPage(
      (q) => pages.refs(q),
      (page) => {
        for (const { id, hash } of page.rows) refs.set(id, { hash });
      },
    );
  const site = await siteNode(pages, siteId);
  // As read here, whatever the refs said a moment before.
  if (site) refs.set(siteId, { hash: site.hash });
  return { refs, site };
}

/** The history the target lacks: its trees as the target will store them, then their objects. */
class PushedHistory {
  readonly #source: PushSource;
  readonly #imports: ImportRequests;
  readonly #id: string;
  readonly #limits: PageLimits;
  readonly #rows: readonly ImportRow[];
  /** Each body's size on the target. */
  readonly #sizes = new Map<string, number>();
  /** Bodies the target has, checked. */
  readonly #there = new Set<string>();
  sent = 0;

  constructor(
    source: PushSource,
    o: { imports: ImportRequests; id: string; limits: PageLimits; rows: readonly ImportRow[] },
  ) {
    this.#source = source;
    this.#imports = o.imports;
    this.#id = o.id;
    this.#limits = o.limits;
    this.#rows = o.rows;
  }

  async send(): Promise<SnapshotTreeRow[]> {
    await this.#assumeSizes();
    for (;;) {
      const { rows, writes } = await this.#build();
      const lacking = await this.#lacking(writes);
      // A body of another size there makes other records: build them again, then ask again.
      if (await this.#sendBodies(lacking)) continue;
      const split = (w: BucketWrite) => (w.body.startsWith('{"buckets"') ? 1 : 0);
      const records = lacking
        .toSorted((a, b) => split(a) - split(b))
        .map(({ hash, body }) => ({ hash, body }));
      await inPages(records, this.#limits, (buckets) =>
        this.#imports.objects(this.#id, { buckets }),
      );
      return rows;
    }
  }

  /** As the trees say; for a row that came without one, as the bodies are here. */
  async #assumeSizes(): Promise<void> {
    const seen = new Set<string>();
    for (const row of this.#rows) {
      for (const p of row.parts ?? []) for (const r of p.refs) this.#sizes.set(r[3], r[4]);
      if (row.parts) continue;
      for (const { hash } of freshRowRefs(row, seen)) {
        if (this.#sizes.has(hash)) continue;
        const body = await this.#source.body(hash);
        this.#sizes.set(hash, body === undefined ? 0 : utf8Bytes(body));
      }
    }
  }

  async #build(): Promise<{ rows: SnapshotTreeRow[]; writes: BucketWrite[] }> {
    const trees = new ImportTrees(this.#sizes);
    const rows: SnapshotTreeRow[] = [];
    for (const { parts, ...row } of this.#rows) {
      const { nodes, ...header } = JSON.parse(row.body) as SnapshotV1;
      const tree = await (parts ? trees.take(parts) : trees.build({ ...header, nodes }));
      const { root, nodeCount: count, bodyBytes: bytes } = tree;
      const refs = { format: TREE_FORMAT, root, count, bytes } as const;
      const body: SnapshotV2 = { ...header, schemaVersion: 2, refs };
      rows.push({
        ...row,
        body: canonicalJson(body),
        ...{ root, tree: tree.tree, node_count: count, body_bytes: bytes },
      });
    }
    return { rows, writes: trees.writes() };
  }

  async #lacking(writes: readonly BucketWrite[]): Promise<BucketWrite[]> {
    const missing = new Set<string>();
    for (const some of chunked(writes, this.#limits.refs)) {
      const buckets = some.map((w) => w.hash);
      for (const h of (await this.#imports.missing(this.#id, { buckets })).buckets) missing.add(h);
    }
    return writes.filter((w) => missing.has(w.hash));
  }

  /** Sends the bodies `records` name and the target lacks; true when a size was not as assumed. */
  async #sendBodies(records: readonly BucketWrite[]): Promise<boolean> {
    const refs = new Map<string, TreeRef>();
    for (const w of records)
      for (const r of (JSON.parse(w.body) as Partial<LeafRecord>).refs ?? []) {
        const same = refs.get(r[3]);
        if (same && JSON.stringify(same) !== JSON.stringify(r))
          throw new Error(`blob ${r[3]} is named as two different nodes`);
        if (!this.#there.has(r[3])) refs.set(r[3], r);
      }
    let other = false;
    const resize = (hash: string, bytes: number) => {
      if (this.#sizes.get(hash) !== bytes) other = true;
      this.#sizes.set(hash, bytes);
    };
    const missing: TreeRef[] = [];
    let ask = [...refs.values()].sort((a, b) => (a[3] < b[3] ? -1 : 1));
    while (ask.length > 0) {
      const bodies = ask.slice(0, this.#limits.refs);
      const answer = await this.#imports.missing(this.#id, { bodies });
      const [lacks, left] = [new Set(answer.bodies), new Set(answer.left)];
      if (left.size >= bodies.length) throw new Error("the deployment looked at no body");
      for (const r of bodies)
        if (lacks.has(r[3])) missing.push(r);
        else if (!left.has(r[3])) this.#there.add(r[3]);
      for (const [hash, bytes] of answer.sizes) resize(hash, bytes);
      ask = ask.filter((r, i) => i >= bodies.length || left.has(r[3]));
    }
    await inPages(this.#bodies(missing, resize), this.#limits, async (bodies) => {
      await this.#imports.objects(this.#id, { bodies });
      for (const { hash } of bodies) this.#there.add(hash);
      this.sent += bodies.length;
    });
    return other;
  }

  async *#bodies(
    refs: readonly TreeRef[],
    resize: (hash: string, bytes: number) => void,
  ): AsyncGenerator<BodyRow> {
    for (const [id, kind, rev, hash] of refs) {
      const text = await this.#source.body(hash);
      if (text === undefined) throw new Error(`the history references a missing blob ${hash}`);
      let body: string;
      try {
        body = canonicalJson(JSON.parse(text));
      } catch {
        throw new Error(`blob ${hash} is not JSON`);
      }
      resize(hash, utf8Bytes(body));
      yield { id, kind, rev, hash, body };
    }
  }
}

interface Push {
  readonly source: PushSource;
  readonly target: PushTarget;
  readonly rows: readonly ImportRow[];
  readonly first: TargetNodes;
  readonly nodes: NodesToPush;
  readonly mode: ImportMode;
  readonly limits: PageLimits;
  readonly log: (line: string) => void;
}

/**
 * The hash the site's node has as the import starts, when only its publish pointer moved since the
 * first reading; an import that writes the node refuses any other change of it.
 */
async function siteBase(p: Push, now: string | null): Promise<string | null> {
  const { siteId } = p.source.bundle;
  const { site } = p.first;
  if (now === (site?.hash ?? null)) return now;
  const is = await siteNode(p.target.pages, siteId);
  if (!site || !is || (await siteContent(is.body)) !== (await siteContent(site.body)))
    throw new SiteChangedError(siteId, [siteId]);
  return now;
}

/** The snapshots to write: those the target lacks, and a folded one it is to publish. */
async function historyToPush(p: Push, id: string): Promise<ImportRow[]> {
  const { imports } = p.target;
  const write = new Set<string>();
  const { published } = p.nodes;
  const ids = p.rows.map((r) => r.id);
  for (const snapshots of chunked(ids, p.limits.refs)) {
    const { snapshots: missing, folded } = await imports.missing(id, { snapshots });
    for (const s of missing) write.add(s);
    if (published && folded.includes(published)) write.add(published);
  }
  return p.rows.filter((r) => write.has(r.id));
}

async function importOnce(p: Push): Promise<PushPagesResult> {
  const { source, target, nodes, limits, log } = p;
  const { bundle } = source;
  const { imports } = target;
  const { id, site } = await imports.start(p.mode);
  const base = nodes.staged[0]?.id === bundle.siteId ? await siteBase(p, site) : site;

  const media = bundle.media ?? [];
  await target.sendMedia?.(media);
  await inPages(media, limits, (page) => imports.objects(id, { media: page }));

  const rows = await historyToPush(p, id);
  const history = new PushedHistory(source, { imports, id, limits, rows });
  const snapshots = await history.send();
  log(`history: ${history.sent} node bodies sent`);

  const { project, purged } = bundle;
  const total = nodes.staged.length;
  const extra = { ...(project ? { project } : {}), ...(purged?.length ? { purged } : {}) };
  let staged = 0;
  let first = true;
  const send = async (page: NodesToPush["staged"]) => {
    const sent = page.map((n) => (n.id === bundle.siteId ? { ...n, base } : n));
    staged += (await imports.nodes(id, { total, nodes: sent, ...(first ? extra : {}) })).staged;
    first = false;
  };
  await inPages(nodes.staged, limits, send);
  if (first && (project || purged?.length)) await send([]);
  await inPages(snapshots, limits, (page) => imports.snapshots(id, page));

  const result = await imports.commit(id, { nodes: staged });
  return { ...result, snapshots: snapshots.length, blobs: history.sent };
}

/** Writes the site of `source` to `target`. */
export async function pushPages(
  source: PushSource,
  target: PushTarget,
  options: PushPagesOptions = {},
): Promise<PushPagesResult> {
  const { mode = "bootstrap", log = () => {}, limits = PAGE_LIMITS } = options;
  const { siteId } = source.bundle;
  const first = await readTarget(target.pages, siteId);
  const nodes = await nodesToPush(siteId, source.bundle.nodes, first);
  if (mode === "bootstrap" && first.refs.size > 0 && nodes.differing.length > 0)
    throw new SyncConflictError(siteId, [...nodes.differing]);
  // As the deployment would at the first of them, but before the history is sent.
  const { maxNodes = MAX_STAGED_NODES } = options;
  if (nodes.staged.length > maxNodes) throw tooManyNodes(siteId, nodes.staged.length, maxNodes);
  log(`nodes: ${nodes.staged.length} of ${source.bundle.nodes.length} to write`);
  const { snapshots: rows } = await readImportBundle(source.bundle);
  const push: Push = { source, target, rows, first, nodes, mode, limits, log };
  for (let i = 1; ; i++)
    try {
      return await importOnce(push);
    } catch (e) {
      if (codeOf(e) !== "import_expired" || i === MAX_IMPORTS) throw e;
      log("the push paused for too long and was dropped by the deployment; starting it again");
    }
}
