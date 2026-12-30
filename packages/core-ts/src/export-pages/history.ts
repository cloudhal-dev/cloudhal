/**
 * The site's history up to one instant (RFC-0063 §2, #979), read in pages: the snapshot rows, the
 * tree records they reach, and the node bodies the target lacks.
 *
 * **Which snapshots.** Every one created up to the instant, and always the published one. They
 * never change, so they need no second pass. A writer stamps a row before it commits it, so `late`
 * reads the last minute again at the end.
 *
 * **The squash.** It may fold a snapshot after its row was read, and the sweep then deletes the
 * records only that snapshot reached. An object the site no longer has therefore sends the reader
 * back to the rows that name it: a folded one is left out, as by an export that began later, and
 * its children name its parent. A row that is still there and lacks an object is a broken site.
 *
 * **Bodies** pass the checks an import runs on the bodies it writes (hash, contract, field types,
 * catalog) before they are stored, page by page. They are stored before anything names them, so a
 * pull that stops here has changed nothing of the target's site, and the next one skips them.
 * Worker-safe.
 */
import type { NodeRef } from "@cloudhal/core-contracts";
import { canonicalJson, sha256Hex } from "../hash.ts";
import { nodeBodyKey, putNodeBody } from "../node-bodies.ts";
import type { FieldTypeSupport } from "../references/definitions.ts";
import type { CatalogHolder } from "../surfaces/catalog/support.ts";
import type { SnapshotTreeRow, StoragePair } from "../sync-bundle.ts";
import { manifestRecordHashes, treeRecordHashes } from "../sync-bundle-trees.ts";
import { assertSnapshotCatalog } from "../sync-catalog.ts";
import { assertNodeBody, assertSnapshotFieldTypes } from "../sync-checks.ts";
import {
  freshRefs,
  type StoredTrees,
  storedManifest,
  treesOver,
  withParent,
} from "../sync-export-trees.ts";
import { cursorOf, snapshotCursor } from "./cursor.ts";
import { eachPage } from "./marks.ts";
import type { ObjectHashes, ObjectRow, SitePages } from "./types.ts";

/** How long before the instant a row may have been stamped and still land after it was read. */
const LATE_MS = 60_000;

export interface HistoryOptions {
  readonly siteId: string;
  readonly to: StoragePair;
  /** The instant, and the snapshot the site published then. */
  readonly at: string;
  readonly published: string | undefined;
  /** Objects of one request. */
  readonly objects: number;
  readonly fieldTypes?: FieldTypeSupport | undefined;
  readonly catalog?: CatalogHolder | undefined;
}

const byPlace = (a: SnapshotTreeRow, b: SnapshotTreeRow) =>
  a.created_at < b.created_at || (a.created_at === b.created_at && a.id < b.id) ? -1 : 1;

export class PagedHistory {
  readonly #pages: SitePages;
  readonly #o: HistoryOptions;
  /** The rows so far, by id. */
  readonly #rows = new Map<string, SnapshotTreeRow>();
  readonly #records = new Map<string, string>();
  /** Bodies the target holds. */
  readonly #held = new Set<string>();
  readonly #unknown = new Set<string>();
  /** Bodies written to the target. */
  stored = 0;

  constructor(pages: SitePages, options: HistoryOptions) {
    this.#pages = pages;
    this.#o = options;
  }

  /** Oldest first, as `exportSite` orders them. */
  get rows(): SnapshotTreeRow[] {
    return [...this.#rows.values()].sort(byPlace);
  }

  trees(): StoredTrees {
    return treesOver(this.rows, this.#records);
  }

  /** Block names the target's catalog does not know, in the bodies written. */
  get unknownBlocks(): string[] {
    return [...this.#unknown].sort();
  }

  /** The records the rows reach. */
  buckets(): Record<string, string> {
    const trees = this.trees();
    const out: Record<string, string> = {};
    for (const row of this.rows) {
      const tree = trees.treeOf(row);
      for (const hash of tree ? treeRecordHashes(tree) : [])
        out[hash] ??= this.#records.get(hash) as string;
    }
    return out;
  }

  /** Every row, then what they name. */
  async read(): Promise<void> {
    await this.#readRows();
    await this.#readObjects();
  }

  /** The rows of the last minute again, and what the new ones name. */
  async late(): Promise<void> {
    const since = new Date(Date.parse(this.#o.at) - LATE_MS).toISOString();
    const had = this.#rows.size;
    await this.#readRows(cursorOf(since, ""));
    if (this.#rows.size > had) await this.#readObjects();
  }

  async #readRows(after?: string): Promise<void> {
    const { at, published } = this.#o;
    await eachPage(
      (q) => this.#pages.snapshots(q),
      (page) => {
        for (const row of page.rows)
          if ((row.created_at <= at || row.id === published) && !this.#rows.has(row.id))
            this.#rows.set(row.id, row);
        const last = page.rows.at(-1);
        const past = last !== undefined && last.created_at > at;
        return !past || (published !== undefined && !this.#rows.has(published));
      },
      after,
    );
  }

  async #readObjects(): Promise<void> {
    // Each turn that finds something missing leaves a row out or fails, so this ends.
    while (!((await this.#readRecords()) && (await this.#readBodies()))) {
      // Again, without the rows left out.
    }
  }

  /** The records of every tree: the top level, then the leaves of split buckets. */
  async #readRecords(): Promise<boolean> {
    const source = (hash: string) => this.#records.get(hash);
    for (const from of [undefined, source]) {
      const reached = (row: SnapshotTreeRow) => {
        const manifest = storedManifest(row);
        return manifest ? manifestRecordHashes(manifest, from) : [];
      };
      const wanted = new Set<string>();
      for (const row of this.#rows.values())
        for (const hash of reached(row)) if (!this.#records.has(hash)) wanted.add(hash);
      const missing = await this.#fetch("buckets", [...wanted], async (found) => {
        for (const { hash, body } of found) {
          if ((await sha256Hex(body)) !== hash)
            throw new Error(`snapshot tree record ${hash} does not match its content`);
          this.#records.set(hash, body);
        }
      });
      if (missing.size === 0) continue;
      const lacking = this.rows.filter((row) => reached(row).some((h) => missing.has(h)));
      await this.#leaveOut(lacking, (id) => `snapshot ${id}: a tree record is missing`);
      return false;
    }
    return true;
  }

  /** The bodies the target lacks, checked and stored. */
  async #readBodies(): Promise<boolean> {
    const { siteId, to } = this.#o;
    // Every distinct ref to each body: it must be the node all of them name.
    const refs = new Map<string, NodeRef[]>();
    for (const fresh of freshRefs(this.rows, this.trees()))
      for (const ref of fresh) {
        if (this.#held.has(ref.hash)) continue;
        const known = refs.get(ref.hash);
        if (!known) refs.set(ref.hash, [ref]);
        else if (!known.some((r) => r.id === ref.id && r.kind === ref.kind && r.rev === ref.rev))
          known.push(ref);
      }
    const wanted: string[] = [];
    for (const hash of [...refs.keys()].sort())
      if (await to.blobs.head(nodeBodyKey(siteId, hash))) this.#held.add(hash);
      else wanted.push(hash);
    const missing = await this.#fetch("bodies", wanted, (found) => this.#store(found, refs));
    if (missing.size === 0) return true;
    const trees = this.trees();
    const lacking = this.rows.filter((row) => trees.refsOf(row).some((n) => missing.has(n.hash)));
    await this.#leaveOut(lacking, (id) => `snapshot ${id}: a node body is missing`);
    return false;
  }

  async #store(
    found: readonly ObjectRow[],
    refs: ReadonlyMap<string, readonly NodeRef[]>,
  ): Promise<void> {
    const { siteId, to, fieldTypes, catalog } = this.#o;
    const bodies: { hash: string; body: unknown }[] = [];
    for (const { hash, body: text } of found) {
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        // Never the parser's message: it can quote the body.
        throw new Error(`blob ${hash} is not JSON`);
      }
      if ((await sha256Hex(canonicalJson(body))) !== hash)
        throw new Error(`blob ${hash} does not match its content`);
      assertNodeBody(siteId, hash, body, refs.get(hash));
      bodies.push({ hash, body });
    }
    const kinds = new Map(
      found.map(({ hash }) => [hash, refs.get(hash)?.[0]?.kind ?? ""] as const),
    );
    const sites = new Set(found.flatMap(({ hash }) => (kinds.get(hash) === "site" ? hash : [])));
    await assertSnapshotFieldTypes(siteId, bodies, sites, fieldTypes);
    for (const name of await assertSnapshotCatalog(siteId, bodies, kinds, catalog))
      this.#unknown.add(name);
    // Only now: a page with one bad body stores none of them.
    for (const { hash, body } of found) {
      if (await putNodeBody(to.blobs, siteId, hash, body)) this.stored++;
      this.#held.add(hash);
    }
  }

  /** Reads `hashes` in as many requests as they take; returns the ones the site does not have. */
  async #fetch(
    what: keyof ObjectHashes,
    hashes: readonly string[],
    use: (found: readonly ObjectRow[]) => Promise<void>,
  ): Promise<Set<string>> {
    const missing = new Set<string>();
    const left = new Set(hashes);
    while (left.size > 0) {
      const ask = [...left].slice(0, this.#o.objects);
      const page = await this.#pages.objects({ buckets: [], bodies: [], [what]: ask });
      const found = page[what].filter(({ hash }) => left.has(hash));
      await use(found);
      for (const { hash } of found) left.delete(hash);
      for (const hash of page.missing[what]) if (left.delete(hash)) missing.add(hash);
      if (ask.every((hash) => left.has(hash)))
        throw new Error("the export answered none of the objects it was asked for");
    }
    return missing;
  }

  /** Leaves out the `rows` the squash has folded since they were read; fails on any other. */
  async #leaveOut(
    rows: readonly SnapshotTreeRow[],
    problem: (id: string) => string,
  ): Promise<void> {
    for (const row of rows) {
      if (await this.#stillThere(row)) throw new Error(`${problem(row.id)} on the deployment`);
      // As it is now: its own parent may have been left out just before it.
      const parent = this.#rows.get(row.id)?.parent_id ?? null;
      this.#rows.delete(row.id);
      for (const child of this.#rows.values())
        if (child.parent_id === row.id) this.#rows.set(child.id, withParent(child, parent));
    }
  }

  async #stillThere(row: SnapshotTreeRow): Promise<boolean> {
    let there = false;
    await eachPage(
      (q) => this.#pages.snapshots({ ...q, limit: 1 }),
      (page) => {
        there = page.rows.some((r) => r.id === row.id);
        const last = page.rows.at(-1);
        return !there && (last === undefined || byPlace(last, row) < 0);
      },
      // Just before the row: its id without the last character sorts there.
      snapshotCursor({ created_at: row.created_at, id: row.id.slice(0, -1) }),
    );
    return there;
  }
}
