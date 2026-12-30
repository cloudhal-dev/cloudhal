/**
 * Snapshots made from the marks (RFC-0059, amendment A2 and A7, #944), on SQLite and D1: the tree
 * patched in memory is the one built from everything, split buckets included; a save reads what
 * changed and nothing else; and each doubt leads to a full read. That every step of a site's life
 * gives the right tree is `dirty-set-model.test.ts`; races are `snapshot-guard.test.ts`.
 */
import type { Actor, ContentEntry, SnapshotV1 } from "@cloudhal/core-contracts";
import type { BlobStore, SqlDriver } from "@cloudhal/storage";
import { createTableReset, onMiniflare } from "@cloudhal/storage/testing";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prng } from "../src/body-doc/gates/edits.ts";
import { compareNewestTree } from "../src/drift/compare.ts";
import { canonicalJson, sha256Hex } from "../src/hash.ts";
import { seedStarterSite } from "../src/seed.ts";
import {
  type BuiltTree,
  buildTree,
  type LoadedTree,
  patchTree,
  type TreeRecord,
  type TreeRef,
  topKeyOf,
} from "../src/snapshot-tree.ts";
import {
  dirtySetFrom,
  type FullRead,
  PATCH_LIMIT,
  SNAPSHOT_READS,
} from "../src/store/snapshot-patch.ts";
import { SiteGraphStore } from "../src/store.ts";
import type { StoreFactory } from "../src/testing.ts";
import { OldBuild } from "./old-build.ts";
import { isSnapshot, tapped, virtualWaits } from "./snapshot-race.ts";
import { D1_LABEL, d1Backend, SQLITE_LABEL, sqliteBackend } from "./store-backends.ts";

const person: Actor = { kind: "human", id: "user_patch000001", name: "Halil" };
const ada: Actor = { kind: "agent", id: "agent_patch000001", name: "Ada" };
const save = { actor: ada, reason: "agentMutation" } as const;
const T0 = Date.UTC(2026, 11, 28, 12, 0, 0);

it("reads CLOUDHAL_DIRTY_SET: on, and anything else is off", () => {
  expect([" ON ", "on"].map(dirtySetFrom)).toEqual([true, true]);
  expect([undefined, "", "off", "1", "true", "yes"].map(dirtySetFrom)).toEqual(
    Array(6).fill(false),
  );
});

describe("patchTree", () => {
  const ref = (n: number, v: number): TreeRef => [
    `ent_${n}`,
    "contentEntry",
    v,
    `${n}-${v}`.padStart(64, "0"),
    10 + v,
  ];
  /** `built` as loaded from its records, with the leaves of the buckets `keep` names. */
  const loaded = (
    built: BuiltTree,
    records: ReadonlyMap<string, TreeRecord>,
    keep: ReadonlySet<string>,
  ): LoadedTree => {
    const { manifest } = built.loaded;
    const leaves = new Map<string, readonly TreeRef[]>();
    const leafHashes = new Map<string, string>();
    const take = ([key, hash]: readonly [string, string, ...unknown[]]) => {
      const record = records.get(hash);
      if (!record) throw new Error(`no record ${hash}`);
      if ("refs" in record) {
        leaves.set(key, record.refs);
        leafHashes.set(key, hash);
      } else for (const entry of record.buckets) take(entry);
    };
    for (const entry of manifest.buckets) if (keep.has(entry[0])) take(entry);
    return { manifest, leaves, leafHashes };
  };

  // One test a seed: all twelve in one test ran past the 30 s limit on a slow CI runner (#975).
  describe("is the tree all the refs build, whatever changes, with split buckets", () => {
    const maxRefs = 6;
    const SEEDS = Array.from({ length: 12 }, (_, i) => i + 1);
    const ran = new Set<number>();
    let splits = 0;
    let joins = 0;
    let emptied = 0;
    it.each(SEEDS)("seed %i", async (seed) => {
      const rand = prng(seed);
      const refs = new Map<string, TreeRef>();
      const records = new Map<string, TreeRecord>();
      const keepRecords = (tree: BuiltTree) => {
        for (const w of tree.writes) records.set(w.hash, JSON.parse(w.body) as TreeRecord);
      };
      let tree = await buildTree([], undefined, maxRefs);
      keepRecords(tree);
      for (let step = 1; step <= 25; step++) {
        const changes = new Map<string, TreeRef | undefined>();
        // It grows to about 6 refs a bucket, then shrinks to a few in all.
        const remove = step > 15 ? 0.9 : 0.15;
        for (let i = Math.floor(rand() * 260); i >= 0; i--) {
          const n = Math.floor(rand() * 1800);
          const id = `ent_${n}`;
          if (rand() < remove) changes.set(id, undefined);
          else changes.set(id, ref(n, step));
        }
        if (step > 15) for (const id of refs.keys()) if (rand() < 0.4) changes.set(id, undefined);
        for (const [id, r] of changes) r ? refs.set(id, r) : refs.delete(id);
        const tops = new Set(await Promise.all([...changes.keys()].map(topKeyOf)));
        const depth = new Map(tree.loaded.manifest.buckets.map((e) => [e[0], e[4]]));
        const next = await patchTree(loaded(tree, records, tops), changes, maxRefs);
        const whole = await buildTree([...refs.values()], undefined, maxRefs);
        expect(next.root).toBe(whole.root);
        expect(next.tree).toBe(whole.tree);
        expect([next.nodeCount, next.bodyBytes]).toEqual([whole.nodeCount, whole.bodyBytes]);
        const now = new Map(next.loaded.manifest.buckets.map((e) => [e[0], e[4]]));
        for (const [key, was] of depth) {
          if (!now.has(key)) emptied++;
          else if (was === 2 && now.get(key) === 1) joins++;
        }
        for (const [key, d] of now) if (d === 2 && depth.get(key) !== 2) splits++;
        // Nothing the new tree names is left unwritten, and nothing written is already there.
        for (const w of next.writes) expect(records.has(w.hash) && tops.size === 0).toBe(false);
        keepRecords(next);
        for (const w of whole.writes) expect(records.get(w.hash)).toEqual(JSON.parse(w.body));
        tree = next;
      }
      ran.add(seed);
    });

    it("splits, joins and empties buckets on the way", ({ skip }) => {
      if (ran.size < SEEDS.length) skip("counted over every seed only");
      expect(Math.min(splits, joins, emptied)).toBeGreaterThan(20);
    });
  });

  it("refuses a bucket it was not given in full", async () => {
    const refs = Array.from({ length: 600 }, (_, n) => ref(n, 1));
    const { loaded: tree } = await buildTree(refs, undefined);
    const top = await topKeyOf("ent_1");
    const without = { ...tree, leaves: new Map([...tree.leaves].filter(([key]) => key !== top)) };
    await expect(patchTree(without, new Map([["ent_1", ref(1, 2)]]))).rejects.toThrow(
      `snapshot bucket ${top} is not loaded in full`,
    );
  });
});

function patchSuite(label: string, factory: StoreFactory): void {
  describe(`snapshots from the marks (#944): ${label}`, { timeout: 120_000 }, () => {
    let sql: SqlDriver;
    let blobs: BlobStore;
    let now = T0;
    let store: SiteGraphStore;
    let siteId = "";
    const reset = createTableReset();
    const iso = () => new Date(now).toISOString();
    const over = (driver: SqlDriver, dirtySet = true, actor?: Actor) =>
      new SiteGraphStore({
        sql: driver,
        blobs,
        now: () => new Date(now),
        dirtySet,
        actor,
        snapshotWaits: virtualWaits().waits,
      });
    const old = () => new OldBuild(sql, blobs, iso);

    const create = (slug: string) =>
      store.createContentEntry({
        siteId,
        collection: "posts",
        slug,
        locale: "en",
        status: "draft",
        title: slug,
        body: { format: "markdown", value: `# ${slug}` },
        fields: {},
        tags: [],
        author: person,
      } as never) as Promise<ContentEntry>;
    const edit = async (id: string, title: string) => {
      const e = (await store.getContentEntry(id)) as ContentEntry;
      return over(sql, true, ada).updateContentEntry({ ...e, title });
    };

    beforeEach(async () => {
      ({ sql, blobs } = await factory.create());
      now = T0;
      store = over(sql);
      await reset(sql, () => store.init());
      siteId = (await seedStarterSite(store, { name: "Patch", slug: "patch" })).id;
      for (const slug of ["second", "third"]) await create(slug);
      await sql.run("UPDATE site_dirty SET at = ? WHERE node_id = '*'", [iso()]);
      now += 1000;
      await store.createSnapshot(siteId, { actor: person, reason: "manual" });
      now += 1000;
    });
    afterAll(() => factory.dispose?.());

    const bySlug = async (slug: string) =>
      (await store.listContentEntries(siteId)).find((e) => e.slug === slug) as ContentEntry;
    const newest = async () => (await store.latestSnapshot(siteId)) as SnapshotV1;
    /** The snapshot `take` writes: how it read the site, and that it holds all of it. */
    const how = async (
      take: () => Promise<{ id: string }> = () => store.recordOwn(siteId, save),
    ) => {
      const before = { ...SNAPSHOT_READS };
      const { id } = await take();
      const last = await newest();
      expect(last.id).toBe(id);
      expect(last.nodes).toEqual(await store.currentNodeRefs(siteId));
      now += 1000;
      return (Object.keys(before) as (keyof typeof before)[]).filter(
        (k) => SNAPSHOT_READS[k] !== before[k],
      );
    };
    const full = (why: FullRead) => [why];

    it("reads what changed, and never the site", async () => {
      const calls: string[] = [];
      const seen = over(tapped(sql, (_, q) => void calls.push(q)));
      const { id } = await bySlug("second");
      const gone = await bySlug("third");
      await edit(id, "Again");
      await store.deleteContentEntry(gone);
      const added = await create("fourth");
      expect(await how(() => seen.recordSave(siteId, save))).toEqual(["patched"]);
      expect((await newest()).summary).toEqual({ added: 1, changed: 1, removed: 1 });
      const nodes = calls.filter((q) => /\bnodes\b/.test(q));
      expect(nodes.filter((q) => !q.startsWith("INSERT INTO snapshots ("))).toHaveLength(1);
      expect(nodes[0]).toContain("LEFT JOIN nodes AS n ON n.id = c.id");
      const plan = await sql.all<{ detail: string }>(
        `EXPLAIN QUERY PLAN ${nodes[0]}`,
        Array(5).fill(siteId),
      );
      const steps = plan.map((p) => p.detail).filter((d) => /\b(nodes|n|site_dirty)\b/.test(d));
      expect(steps.length).toBeGreaterThan(3);
      expect(steps.filter((d) => !/^SEARCH .* USING .*INDEX/.test(d))).toEqual([]);
      // The newest snapshot, the changed nodes, their buckets, and the batch.
      expect(calls.length).toBeLessThanOrEqual(4);
      const authors = await sql.all<{ node_id: string; actor: string }>(
        "SELECT node_id, actor FROM node_history WHERE snapshot_id = ? ORDER BY node_id",
        [(await newest()).id],
      );
      expect(authors.map((a) => a.node_id)).toEqual([added.id, gone.id, id].sort());
      expect(JSON.parse(authors.find((a) => a.node_id === id)?.actor as string)).toEqual(ada);
    });

    it("answers a header, with its label and metadata, on and off", async () => {
      for (const on of [true, false]) {
        await edit((await bySlug("second")).id, `Title ${on}`);
        const input = { ...save, label: "op by Ada", metadata: { "cloudhal.op": "op_1" } };
        const made = await over(sql, on).recordOwn(siteId, input);
        expect(made).not.toHaveProperty("nodes");
        expect(made).toMatchObject(input);
        const { nodes: _, ...header } = await newest();
        expect(made).toEqual(header);
        now += 1000;
      }
    });

    it("gives a snapshot of its own a row, with nothing to record", async () => {
      const before = await newest();
      expect(await how()).toEqual(["patched"]);
      const after = await newest();
      expect(after.parentId).toBe(before.id);
      expect(after.summary).toEqual({ added: 0, changed: 0, removed: 0 });
    });

    it("reads in full for a caller who wants the refs, for a publish, and while it is off", async () => {
      await edit((await bySlug("second")).id, "One");
      expect(
        await how(() => store.createSnapshot(siteId, { actor: person, reason: "manual" })),
      ).toEqual(full("asked"));
      expect(
        await how(() => store.createSnapshot(siteId, { actor: person, reason: "publish" })),
      ).toEqual(full("asked"));
      // Held nodes stay out of a publish, so none is patched, whichever method makes it.
      const publish = { actor: person, reason: "publish" } as const;
      await edit((await bySlug("second")).id, "Published");
      expect(await how(() => store.recordOwn(siteId, publish))).toEqual(full("asked"));
      await edit((await bySlug("second")).id, "Two");
      expect(await how(() => over(sql, false).recordSave(siteId, save))).toEqual([]);
    });

    it("reads in full while a whole-site mark stands, and patches after it", async () => {
      await sql.run(
        "INSERT INTO site_dirty (site_id, node_id, hash, at) VALUES (?, '*', 'token', ?)",
        [siteId, new Date(now + 5000).toISOString()],
      );
      expect(await how()).toEqual(full("whole_site"));
      now += 10_000;
      expect(await how()).toEqual(full("whole_site")); // this one drops it
      expect(await how()).toEqual(["patched"]);
    });

    it("reads in full after a snapshot that is no copy of the working copy", async () => {
      const { id } = await bySlug("second");
      await old().update(id, "Older build");
      await old().snapshot(siteId);
      now += 1000;
      expect(await how()).toEqual(full("head"));
      await sql.run("UPDATE snapshots SET working = NULL WHERE id = ?", [(await newest()).id]);
      expect(await how()).toEqual(full("head"));
      expect(await how()).toEqual(["patched"]);
    });

    it("takes rows without a stamp for marked ones, and stamps them", async () => {
      const { id } = await bySlug("second");
      await old().update(id, "Older build");
      await old().insert(id, { id: "entry_OLD0000000000000001", key: "by-old" });
      expect(await how()).toEqual(["patched"]);
      const bare = await sql.all("SELECT id FROM nodes WHERE marked IS NOT hash");
      expect(bare).toEqual([]);
    });

    it("stamps old rows 500 a snapshot, and patches once few are left", async () => {
      const { id } = await bySlug("second");
      const e = (await store.getContentEntry(id)) as ContentEntry;
      const rows = 2 * PATCH_LIMIT + 60;
      // Rows from before migration 0054: never stamped, never marked, and in no snapshot yet.
      for (let from = 0; from < rows; from += 90)
        await sql.batch(
          Array.from({ length: Math.min(90, rows - from) }, (_, i) => {
            const n = String(from + i).padStart(5, "0");
            const node = { ...e, id: `entry_BEFORE00000000${n}`, slug: `before-${n}`, rev: 1 };
            return {
              sql: "INSERT INTO nodes (id, site_id, kind, key, rev, hash, body, created_at, updated_at) VALUES (?, ?, 'contentEntry', ?, 1, ?, ?, ?, ?)",
              params: [
                node.id,
                siteId,
                `posts/en/${node.slug}`,
                n.padStart(64, "0"),
                JSON.stringify(node),
                iso(),
                iso(),
              ],
            };
          }),
        );
      const left = async () =>
        (await sql.get<{ n: number }>("SELECT count(*) AS n FROM nodes WHERE marked IS NOT hash"))
          ?.n;
      expect(await how()).toEqual(full("too_many"));
      expect(await left()).toBe(rows - PATCH_LIMIT);
      expect(await how()).toEqual(full("too_many"));
      expect(await left()).toBe(rows - 2 * PATCH_LIMIT);
      expect(await how()).toEqual(["patched"]);
      expect(await left()).toBe(0);
      // With the switch off nothing is stamped that never was.
      await sql.run("UPDATE nodes SET marked = NULL WHERE id = ?", [id]);
      await over(sql, false).recordOwn(siteId, save);
      expect(await left()).toBe(1);
    });

    it("reads in full when a node is older than in the newest tree", async () => {
      const { id } = await bySlug("second");
      const first = await sql.get<{ body: string }>("SELECT body FROM nodes WHERE id = ?", [id]);
      await edit(id, "Newer");
      expect(await how()).toEqual(["patched"]);
      await old().update(id, first as { body: string });
      expect(await how()).toEqual(full("older_rev"));
    });

    it("reads in full, without the guard, after two seconds of misses", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const { waits, advance } = virtualWaits();
      const { id } = await bySlug("second");
      await edit(id, "Mine");
      const rival = over(sql);
      const late = tapped(sql, async (name, q) => {
        if (name !== "batch" || !isSnapshot(q) || !q.includes("LIMIT 1) IS ?")) return;
        advance(500);
        now += 1000;
        await rival.recordOwn(siteId, save);
      });
      const before = { ...SNAPSHOT_READS };
      const loser = new SiteGraphStore({
        sql: late,
        blobs,
        now: () => new Date(now),
        dirtySet: true,
        snapshotWaits: waits,
      });
      const made = await loser.recordOwn(siteId, save);
      expect(SNAPSHOT_READS.contended).toBe(before.contended + 1);
      expect(SNAPSHOT_READS.patched).toBeGreaterThan(before.patched + 1); // the rival's
      expect(warn).toHaveBeenCalledTimes(1);
      warn.mockRestore();
      const last = await newest();
      expect(last.id).toBe(made.id);
      expect(last.nodes).toEqual(await store.currentNodeRefs(siteId));
      now += 1000;
      expect(await how()).toEqual(full("head")); // it was no guarded copy
      expect(await how()).toEqual(["patched"]);
    });

    it("takes no media from a bucket whose own are not recorded", async () => {
      const file = (text: string) =>
        store.ingestAsset({
          siteId,
          bytes: new TextEncoder().encode(`%PDF-1.4\n${text}\n%%EOF`),
          declaredType: "application/pdf",
          filename: `${text}.pdf`,
          uploadedBy: person,
          source: { kind: "upload" },
        });
      const { asset } = await file("kept");
      expect(await how()).toEqual(["patched"]);
      // A new node beside the file, in the same bucket of the tree.
      const top = await topKeyOf(asset.id);
      let n = 0;
      while ((await topKeyOf(`entry_BESIDE${String(n).padStart(14, "0")}`)) !== top) n++;
      const beside = `entry_BESIDE${String(n).padStart(14, "0")}`;
      await old().insert((await bySlug("second")).id, { id: beside, key: "beside" });
      expect(await how()).toEqual(["patched"]);
      const media = () =>
        sql.all<{ sha256: string }>(
          `SELECT DISTINCT m.sha256 FROM snapshots AS s, json_each(s.tree, '$.buckets') AS e
           JOIN bucket_blobs AS m ON m.site_id = s.site_id AND m.bucket_hash = json_extract(e.value, '$[1]')
           WHERE s.id = (SELECT id FROM snapshots ORDER BY created_at DESC, rowid DESC LIMIT 1)`,
        );
      expect(await media()).toEqual([{ sha256: asset.sha256 }]);
      // As an import or an older build leaves its buckets until the backfill.
      await sql.run("UPDATE snapshot_buckets SET blobs = NULL");
      await sql.run("DELETE FROM bucket_blobs");
      await edit(beside, "Edited");
      expect(await how()).toEqual(full("media"));
      expect(await media()).toEqual([{ sha256: asset.sha256 }]);
    });

    describe("when a record of the newest tree is not right", () => {
      const recordOf = async (id: string) => {
        const top = await topKeyOf(id);
        const { tree } = (await sql.get<{ tree: string }>(
          "SELECT tree FROM snapshots ORDER BY created_at DESC, rowid DESC LIMIT 1",
        )) as { tree: string };
        const { buckets } = JSON.parse(tree) as { buckets: [string, string][] };
        return buckets.find((b) => b[0] === top)?.[1] as string;
      };

      it("fails, as a full read does, with the marks kept, when it is missing", async () => {
        const { id } = await bySlug("second");
        const before = await newest();
        const hash = await recordOf(id);
        await edit(id, "Again");
        const row = await sql.get<{ body: string }>(
          "SELECT body FROM snapshot_buckets WHERE hash = ?",
          [hash],
        );
        await sql.run("DELETE FROM snapshot_buckets WHERE hash = ?", [hash]);
        await expect(store.recordSave(siteId, save)).rejects.toThrow(/tree record .* is missing/);
        expect(await sql.get("SELECT 1 FROM site_dirty WHERE node_id = ?", [id])).toBeDefined();
        expect((await store.snapshotRefs.headers(siteId, { limit: 1 }))[0]?.id).toBe(before.id);
        await sql.run(
          "INSERT INTO snapshot_buckets (site_id, hash, body, refs, bytes, created_at, blobs) VALUES (?, ?, ?, 1, 1, ?, 1)",
          [siteId, hash, row?.body as string, iso()],
        );
        expect(await how()).toEqual(["patched"]);
      });

      it("reads in full when it is another one's", async () => {
        const { id } = await bySlug("second");
        await edit(id, "Again");
        await sql.run("UPDATE snapshot_buckets SET body = ? WHERE hash = ?", [
          '{"refs":[]}',
          await recordOf(id),
        ]);
        expect(await how()).toEqual(full("records"));
      });

      it("reads in full when the tree is not what its root says", async () => {
        const { id } = await bySlug("second");
        await edit(id, "Again");
        await sql.run("UPDATE snapshots SET root = ?", ["0".repeat(64)]);
        expect(await how()).toEqual(full("records"));
      });

      it("reads in full when a bucket holds another number of nodes than its entry says", async () => {
        const { id } = await bySlug("second");
        await edit(id, "Again");
        const top = await topKeyOf(id);
        const { tree } = (await sql.get<{ tree: string }>(
          "SELECT tree FROM snapshots ORDER BY created_at DESC, rowid DESC LIMIT 1",
        )) as { tree: string };
        const manifest = JSON.parse(tree) as { buckets: [string, string, number][] };
        for (const b of manifest.buckets) if (b[0] === top) b[2]++;
        const text = canonicalJson(manifest);
        await sql.run("UPDATE snapshots SET tree = ?, root = ?", [text, await sha256Hex(text)]);
        expect(await how()).toEqual(full("records"));
      });

      it("copies the name of one it did not need, and the daily check tells", async () => {
        const [second, third] = [await bySlug("second"), await bySlug("third")];
        await edit(second.id, "Again");
        const hash = await recordOf(third.id);
        expect(hash).not.toBe(await recordOf(second.id));
        await sql.run("DELETE FROM snapshot_buckets WHERE hash = ?", [hash]);
        await store.recordSave(siteId, save).catch((e: unknown) => {
          // The oracle reads the whole tree, and cannot.
          expect(String(e)).toMatch(/is missing/);
        });
        expect((await compareNewestTree(sql, siteId)).state).toBe("unreadable");
      });
    });

    it("goes on and off while a site is edited", async () => {
      const seen: string[][] = [];
      for (let i = 0; i < 12; i++) {
        const on = i % 3 !== 1;
        const e = await create(`step-${i}`);
        await edit((await bySlug("second")).id, `Step ${i}`);
        if (i % 2 === 0) await store.deleteContentEntry(e);
        if (i % 4 === 3) await old().update((await bySlug("third")).id, `Old ${i}`);
        const reads = await how(() => over(sql, on).recordSave(siteId, save));
        seen.push(reads);
        expect((await compareNewestTree(sql, siteId)).state).toBe("same");
      }
      expect(seen).toEqual(seen.map((_, i) => (i % 3 !== 1 ? ["patched"] : [])));
    });
  });
}

patchSuite(SQLITE_LABEL, sqliteBackend());
onMiniflare("snapshots from the marks (#944)", () => patchSuite(D1_LABEL, d1Backend()));
