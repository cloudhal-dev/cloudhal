/**
 * The oracle of the body sweep's model test (#787). It never looks at the sweep's live set: it asks
 * the real readers for everything a person or an agent can still open, and checks each body against
 * the hash that names it:
 *
 * - every snapshot in full, its refs as they were when it was written; one the squash folded
 *   (RFC-0059 §4.4) answers `snapshot_squashed` with a snapshot that is there in full, was never
 *   live, had one author and one run at most (#945), and every version it held can still be read (its own and its ancestors' history rows);
 * - every `node_history` row, and `revertTarget` for every version of a node that still exists;
 * - the target and base of every release item, finished releases included (the release diff);
 * - an export of the site in both bundle formats, and (once a run) its import elsewhere;
 * - the published snapshot as a cold isolate serves it: with its packs, and with no cache at all;
 * - the pending changes, and the diff between the published and the newest snapshot;
 * - the newest snapshot against the nodes and marks, as the daily check compares them (#943).
 */
import type { NodeRef } from "@cloudhal/core-contracts";
import type { BlobStore } from "@cloudhal/storage";
import { compareNewestTree } from "../../src/drift/compare.ts";
import { SnapshotSquashedError } from "../../src/errors.ts";
import { runGc } from "../../src/gc/index.ts";
import { parseGcModes } from "../../src/gc/mode.ts";
import { reachedBuckets } from "../../src/gc/sweep-buckets.ts";
import { canonicalJson, nodeHash, sha256Hex } from "../../src/hash.ts";
import { ScopedIndex } from "../../src/index-scopes-read.ts";
import { nodeHistory } from "../../src/node-history.ts";
import { isRevertRefusal, revertTarget } from "../../src/node-revert.ts";
import { PACK_KINDS } from "../../src/packs.ts";
import { PackCache } from "../../src/packs-cache.ts";
import { readSnapshotIndex } from "../../src/packs-index-snapshot.ts";
import { readLayout } from "../../src/packs-layout.ts";
import { snapshotLeaves } from "../../src/packs-snapshot.ts";
import { SiteGraphStore } from "../../src/store.ts";
import { exportSite, importSite } from "../../src/sync.ts";
import { rememberRelease } from "./ops-release.ts";
import { forget } from "./ops-storage.ts";
import { DAY, HOUR, type Pair, type World } from "./world.ts";

/** Notes the snapshots and releases written since the last call, as their readers give them. */
export async function remember(p: Pair): Promise<void> {
  const rows = await p.raw.sql.all<{ id: string; site_id: string }>(
    "SELECT id, site_id FROM snapshots",
  );
  for (const r of rows) {
    if (p.snapshots.has(r.id)) continue;
    const snap = await p.store.getSnapshot(r.id);
    if (!snap) throw new Error(`snapshot ${r.id} cannot be read`);
    p.snapshots.set(r.id, { siteId: r.site_id, refs: snap.nodes });
  }
  const there = new Set<string>();
  for (const siteId of p.sites)
    for (const release of await p.svc.list(siteId, { limit: 200 })) {
      there.add(release.id);
      rememberRelease(p, release);
    }
  for (const siteId of p.sites) {
    const live = (await p.store.getSite(siteId))?.publishedSnapshotId;
    if (live) p.wasLive.add(live);
  }
  // Pruned with the schedules cleanup, or gone with their site.
  for (const id of p.pinned.keys()) if (!there.has(id)) p.pinned.delete(id);
}

class SiteCheck {
  readonly #w: World;
  readonly #p: Pair;
  readonly #siteId: string;
  /** Hashes read back and verified in this check. */
  readonly #good = new Set<string>();

  constructor(w: World, p: Pair, siteId: string) {
    this.#w = w;
    this.#p = p;
    this.#siteId = siteId;
  }

  fail(what: string): void {
    this.#w.failures.push(`${this.#p.name}/${this.#siteId}: ${what}`);
  }

  /** One reader; whatever it throws is a finding. */
  async reads(what: string, read: () => Promise<void>): Promise<void> {
    try {
      await read();
    } catch (e) {
      this.fail(`${what}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** `ref`'s body through `readSnapshotNode`, once per check. */
  async body(what: string, ref: Pick<NodeRef, "hash">): Promise<void> {
    if (this.#good.has(ref.hash)) return;
    await this.reads(what, async () => {
      const node = await this.#p.store.readSnapshotNode(ref as NodeRef, this.#siteId);
      if ((await nodeHash(node)) !== ref.hash) throw new Error(`${ref.hash} holds other content`);
      this.#good.add(ref.hash);
    });
  }

  async run(): Promise<void> {
    await this.snapshots();
    await this.history();
    await this.releases();
    await this.exports();
    await this.serving();
    await this.diffs();
    this.#w.stats.read += this.#good.size;
  }

  async snapshots(): Promise<void> {
    for (const [id, known] of this.#p.snapshots) {
      if (known.siteId !== this.#siteId) continue;
      const header = await this.#p.store.snapshotRefs.header(id);
      await this.reads(`snapshot ${id}`, async () => {
        if (header?.squashedInto) return this.folded(id, header.squashedInto);
        const snap = await this.#p.store.getSnapshot(id);
        if (canonicalJson(snap?.nodes) !== canonicalJson(known.refs))
          throw new Error("its refs changed");
      });
      for (const ref of known.refs) await this.body(`snapshot ${id}, ${ref.id}`, ref);
    }
  }

  /** What a folded snapshot owes: a clear answer, and a target that has what it says. */
  async folded(id: string, into: string): Promise<void> {
    const { store, wasLive } = this.#p;
    this.#w.stats.foldedRead++;
    if (wasLive.has(id)) throw new Error("it was live, and the squash folded it");
    const answer = await store.getSnapshot(id).catch((e: unknown) => e);
    if (!(answer instanceof SnapshotSquashedError) || answer.squashedInto !== into)
      throw new Error(`folded into ${into}, it answers ${String(answer)}`);
    if ((await store.snapshotRefs.header(into))?.squashedInto)
      throw new Error(`folded into ${into}, which is folded itself`);
    const target = await store.getSnapshot(into);
    if (!target) throw new Error(`folded into ${into}, which is gone`);
    const made = await this.#p.raw.sql.get<{ authors: number; runs: number }>(
      `SELECT (SELECT count(DISTINCT json_extract(actor, '$.id')) FROM node_history WHERE snapshot_id = ?) AS authors,
  (SELECT count(DISTINCT run_id) FROM audit WHERE snapshot_id = ?) AS runs`,
      [id, id],
    );
    if (made && made.authors > 1) throw new Error(`folded with changes of ${made.authors} authors`);
    if (made && made.runs > 1) throw new Error(`folded, and ${made.runs} runs name it`);
  }

  async history(): Promise<void> {
    const { store, raw } = this.#p;
    const nodes = await raw.sql.all<{ node_id: string }>(
      "SELECT DISTINCT node_id FROM node_history WHERE site_id = ?",
      [this.#siteId],
    );
    const working = new Map((await store.currentNodeRefs(this.#siteId)).map((r) => [r.id, r]));
    for (const { node_id: nodeId } of nodes) {
      let cursor: string | undefined;
      do {
        const page = await nodeHistory(store.sql, this.#siteId, nodeId, { limit: 200, cursor });
        for (const row of page.entries) {
          await this.body(`history of ${nodeId}`, row);
          const now = working.get(nodeId);
          if (row.change === "removed" || !now || now.kind !== row.kind) continue;
          if (row.kind !== "page" && row.kind !== "contentEntry") continue;
          await this.reads(`revert ${nodeId} to ${row.hash}`, async () => {
            const { rev } = now;
            const t = await revertTarget(store, {
              siteId: this.#siteId,
              nodeId,
              hash: row.hash,
              rev,
            });
            if (isRevertRefusal(t)) throw new Error(t.message);
          });
        }
        cursor = page.cursor;
      } while (cursor);
    }
  }

  async releases(): Promise<void> {
    for (const r of await this.#p.svc.list(this.#siteId, { limit: 200 })) {
      this.#w.count(this.#w.stats.states, r.state);
      for (const i of r.items) {
        if (i.kind === "set") await this.body(`release ${r.id} (${r.state}) target`, i.target);
        if (i.base) await this.body(`release ${r.id} (${r.state}) base`, i.base);
      }
    }
    for (const [id, known] of this.#p.pinned)
      if (known.siteId === this.#siteId)
        for (const hash of known.hashes) await this.body(`release ${id}, as pinned`, { hash });
  }

  async exports(): Promise<void> {
    await this.reads("export", async () => {
      const v2 = this.#w.stats.checks % 2 === 0;
      const bundle = await exportSite(this.#p.raw, this.#siteId, {
        ...(v2 ? { format: "cloudhal.site-bundle@2" } : {}),
      });
      for (const row of bundle.snapshots)
        if (JSON.parse(row.body).squashedInto) throw new Error(`${row.id} travels folded`);
      for (const [hash, text] of Object.entries(bundle.blobs))
        if (!this.#good.has(hash) && (await sha256Hex(text)) !== hash)
          throw new Error(`${hash} exports other content`);
    });
  }

  /** The published snapshot as a new isolate loads it, from its packs and from bodies alone. */
  async serving(): Promise<void> {
    const live = (await this.#p.store.getSite(this.#siteId))?.publishedSnapshotId;
    if (!live) return;
    const snapshot = { id: live, siteId: this.#siteId };
    for (const [how, blobs] of [
      ["with packs", this.#p.raw.blobs],
      ["cold, no packs", withoutCaches(this.#p.raw.blobs)],
    ] as const) {
      const ctx = { sql: this.#p.raw.sql, blobs };
      const store = new SiteGraphStore(ctx);
      await this.reads(`serve ${live} ${how}`, async () => {
        const wanted = ((await store.snapshotRefs.refs(live)) ?? []).filter((r) =>
          PACK_KINDS.has(r.kind),
        );
        const read = await store.readSnapshotPacks(snapshot, {
          fill: true,
          cache: new PackCache(0),
        });
        if (read === "legacy") {
          const full = await store.getSnapshot(live);
          if (!full) throw new Error("it is gone");
          const bodies = await store.readSnapshotBundle(full, { only: wanted });
          for (const r of wanted) if (!bodies?.has(r.hash)) throw new Error(`no body for ${r.id}`);
          return;
        }
        for (const r of wanted)
          if ((await nodeHash(read.bodies.get(r.hash))) !== r.hash)
            throw new Error(`node body ${r.hash} of ${r.id} not found`);
        const leaves = await snapshotLeaves(ctx.sql, live);
        if (!Array.isArray(leaves)) throw new Error("its leaves cannot be read");
        const layout = await readLayout(blobs, this.#siteId);
        const options = { leaves, layout, cache: new PackCache(0) };
        if (layout?.index?.locales) {
          const scoped = await ScopedIndex.open(ctx, snapshot, { ...options, layout });
          await scoped.locale("en");
        } else {
          const index = await readSnapshotIndex(ctx, snapshot, options);
          for (const r of wanted)
            if (!index.bodies.has(r.hash)) throw new Error(`the index lacks ${r.id} at ${r.hash}`);
        }
      });
    }
  }

  async diffs(): Promise<void> {
    const { store } = this.#p;
    await this.reads("pending changes", async () => {
      const pending = await store.pendingChanges(this.#siteId);
      for (const c of pending.changed) await this.body(`live version of ${c.before.id}`, c.before);
      const live = (await store.getSite(this.#siteId))?.publishedSnapshotId;
      const latest = await store.latestSnapshot(this.#siteId);
      if (live && latest) await store.diffSnapshots(live, latest.id);
    });
  }
}

/** The blob store of a deployment whose packs, index packs and bundles are all gone. */
function withoutCaches(blobs: BlobStore): BlobStore {
  const cache = (key: unknown) =>
    ["packs/", "index/", "bundles/"].some((p) => String(key).startsWith(p));
  return new Proxy(blobs, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target) as unknown;
      if (typeof value !== "function") return value;
      return async (...args: unknown[]) =>
        (prop === "get" || prop === "head") && cache(args[0])
          ? null
          : (value as (...a: unknown[]) => unknown).apply(target, args);
    },
  });
}

/** Everything readable on `p`, read back. */
export async function check(w: World, p: Pair): Promise<void> {
  w.stats.checks++;
  for (const siteId of p.sites) {
    if (!(await p.store.getSite(siteId))) continue;
    await new SiteCheck(w, p, siteId).run();
    await checkDrift(w, p, siteId);
  }
}

/** The daily check (#943) on a site whose writers all mark: it never has anything to say. */
async function checkDrift(w: World, p: Pair, siteId: string): Promise<void> {
  const found = await compareNewestTree(p.raw.sql, siteId);
  w.count(w.stats.drift, found.state);
  if (found.state === "drift")
    w.failures.push(`unmarked: ${p.name}/${siteId}: drift: ${JSON.stringify(found.drift)}`);
  if (found.state === "unreadable")
    w.failures.push(`${p.name}/${siteId}: ${found.head} lacks ${found.missing} tree record(s)`);
}

/** The site's export, imported into an empty installation and read back there. */
export async function checkCopy(w: World, p: Pair, siteId: string): Promise<void> {
  if (!(await p.store.getSite(siteId))) return;
  const to = await w.addPair("copy");
  try {
    await w.bringMedia(to);
    await importSite(to.raw, await exportSite(p.raw, siteId));
    to.sites.push(siteId);
    await remember(to);
    await check(w, to);
  } catch (e) {
    w.failures.push(`${p.name}/${siteId}: copied elsewhere: ${(e as Error).message}`);
  } finally {
    forget(to, siteId);
    w.pairs.splice(w.pairs.indexOf(to), 1);
    await to.raw.sql.close();
  }
}

/**
 * Whole passes with nothing beside them, days after the last write: no tree record is left that
 * no snapshot reaches. A fold that forgot its marks leaves its buckets for good, and with them
 * every body and file they name; so does a sweep that never settles them, so it is the model's own
 * sweep, with whatever a mutant took from it.
 */
export async function checkLeaks(w: World, p: Pair, siteId: string): Promise<void> {
  const { sql } = p.raw;
  for (let i = 0; i < 3; i++) {
    w.advance(DAY + HOUR);
    for (let more = true, runs = 0; more; runs++) {
      const r = await runGc({ ...p.sweepIo, modes: parseGcModes("on"), now: w.date(), siteId });
      if (r.report?.skipped || runs > 400) return;
      more = r.more;
    }
  }
  const dead = await sql.all<{ hash: string }>(
    `${reachedBuckets("s.site_id = ? AND s.tree IS NOT NULL")}
SELECT hash FROM snapshot_buckets WHERE site_id = ? AND hash NOT IN (SELECT hash FROM live WHERE hash IS NOT NULL)`,
    [siteId, siteId, siteId],
  );
  w.stats.clean++;
  if (dead.length > 0)
    w.failures.push(`${p.name}/${siteId}: ${dead.length} tree records leaked: ${dead[0]?.hash}`);
}
