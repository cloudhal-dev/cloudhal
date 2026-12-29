/**
 * What the store's write engines (`sites`, `pages`, `entries`, `snapshots`) share with
 * `SiteGraphStore`: storage, the clock and ids, the taxonomy and asset engines, and the store's
 * private helpers as closures. Built once in the store's constructor.
 */

import type { Actor, ContentEntry, Page, Site } from "@cloudhal/core-contracts";
import type { BlobStore, SqlDriver } from "@cloudhal/storage";
import type { AssetEngine } from "../assets.ts";
import { type GraphStatement, graphCas, type MarkAuthor, type NodeWrite } from "../node-marks.ts";
import { mapUniqueViolation } from "../node-sql.ts";
import type { SiteGraphStore } from "../store.ts";
import type { TaxonomyEngine } from "../taxonomy.ts";
import type { SnapshotWaits } from "./snapshot-retry.ts";

/** What `runUnique` needs beside the write itself. */
export interface UniqueWrite {
  readonly kind: string;
  readonly key: string;
  /** Statements of the same batch, anchored on the write's new hash. */
  readonly extra?: readonly GraphStatement[] | undefined;
  readonly author: MarkAuthor;
}

/** One write (plus anchored index statements, in one batch); unique violations mapped. */
export async function runUnique(
  sql: SqlDriver,
  write: NodeWrite,
  { kind, key, extra, author }: UniqueWrite,
): Promise<{ changes: number }> {
  try {
    const [first] = await graphCas(sql, [write, ...(extra ?? [])], author);
    return { changes: first?.changes ?? 0 };
  } catch (e) {
    throw mapUniqueViolation(e, kind, key);
  }
}

export interface StoreContext {
  /** The public store, for reads (`getSite`, `getSnapshot`, …) and `blocks`/`themeSettings`. */
  readonly graph: SiteGraphStore;
  readonly sql: SqlDriver;
  readonly blobs: BlobStore;
  readonly stamp: () => string;
  readonly newId: (prefix: string) => string;
  /** How a snapshot waits after another one landed first (RFC-0059 A4). */
  readonly waits: SnapshotWaits;
  /** Snapshots are made from the marked nodes (`CLOUDHAL_DIRTY_SET`, RFC-0059 A2, #944). */
  readonly dirtySet: boolean;
  readonly tax: TaxonomyEngine;
  readonly assets: AssetEngine;
  readonly revOf: (id: string) => Promise<number | undefined>;
  /** One write (plus anchored statements, in one batch); unique violations mapped. */
  readonly runUnique: (write: NodeWrite, options: UniqueWrite) => Promise<{ changes: number }>;
  /** Who the store writes as (`SiteGraphStore.as`): the author of its marks (RFC-0059 A3). */
  readonly actor: Actor | undefined;
  readonly checkGates: (
    siteId: string,
    before: Page["availability"],
    after: Page["availability"],
  ) => Promise<void>;
  readonly liveEntry: (site: Site, id: string) => Promise<ContentEntry | undefined>;
  readonly shownLive: (site: Site, id: string) => Promise<boolean>;
}
