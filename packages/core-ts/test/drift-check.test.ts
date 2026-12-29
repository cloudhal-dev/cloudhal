/**
 * The daily check of a site's newest snapshot (RFC-0059, amendment A6, #943), on SQLite and D1: a
 * tree broken by hand is repaired once and reported once; writers at every storage call of the
 * check are no drift, and each condition that sees to it is taken away in turn; what an older build
 * leaves without a mark (A7) is found.
 */
import type { Actor, ContentEntry, Site } from "@cloudhal/core-contracts";
import type { BlobStore, SqlDriver, SqlValue } from "@cloudhal/storage";
import { createTableReset, onMiniflare } from "@cloudhal/storage/testing";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { compareNewestTree } from "../src/drift/compare.ts";
import {
  DRIFT_ACTOR,
  DRIFT_BUDGETS,
  type DriftBudget,
  runDriftCheck,
  type SiteCheck,
} from "../src/drift/run.ts";
import { GC_BUDGETS, GcMeter } from "../src/gc/state.ts";
import { markWholeSites } from "../src/node-marks.ts";
import { seedStarterSite } from "../src/seed.ts";
import { buildTree, type TreeRef } from "../src/snapshot-tree.ts";
import { bucketStatements } from "../src/snapshot-tree-sql.ts";
import { SiteGraphStore } from "../src/store.ts";
import type { StoreFactory } from "../src/testing.ts";
import { beforeCall, tapped } from "./snapshot-race.ts";
import { D1_LABEL, d1Backend, SQLITE_LABEL, sqliteBackend } from "./store-backends.ts";

const person: Actor = { kind: "human", id: "user_drift000001", name: "Halil" };
const ada: Actor = { kind: "agent", id: "agent_drift000001", name: "Ada" };
const T0 = Date.UTC(2026, 11, 29, 12, 0, 0);
const DAY = 24 * 3_600_000;

const draft = {
  collection: "posts",
  locale: "en",
  status: "draft",
  body: { format: "markdown", value: "# Text" },
  fields: {},
  tags: [],
};

function driftSuite(label: string, factory: StoreFactory): void {
  describe(`the daily check of the newest snapshot (#943): ${label}`, { timeout: 120_000 }, () => {
    let sql: SqlDriver;
    let blobs: BlobStore;
    let now = T0;
    let store: SiteGraphStore;
    let siteId = "";
    const reset = createTableReset();
    const iso = (ms = now) => new Date(ms).toISOString();
    const over = (driver: SqlDriver, actor?: Actor) =>
      new SiteGraphStore({ sql: driver, blobs, now: () => new Date(now), actor });

    beforeEach(async () => {
      ({ sql, blobs } = await factory.create());
      now = T0;
      store = over(sql);
      await reset(sql, () => store.init());
      siteId = (await seedStarterSite(store, { name: "Drift", slug: "drift" })).id;
      for (const slug of ["second", "third"])
        await store.createContentEntry({
          ...draft,
          slug,
          title: slug,
          siteId,
          author: person,
        } as never);
      // Without the new site's hold, the snapshot drops everything, as an hour later.
      await sql.run("UPDATE site_dirty SET at = ? WHERE node_id = '*'", [iso()]);
      now += 1000;
      await store.createSnapshot(siteId, { actor: person, reason: "manual" });
      now += 1000;
    });
    afterAll(() => factory.dispose?.());

    /** One run at `now`; the site's check, when it was due. */
    const check = async (driver = sql, budget: DriftBudget = DRIFT_BUDGETS.paid) => {
      const r = await runDriftCheck({
        sql: driver,
        blobs,
        budget,
        now: new Date(now),
        clock: () => now,
      });
      expect(r.sites.length).toBeLessThanOrEqual(1);
      return r.sites[0];
    };
    const entries = async () =>
      (await store.listContentEntries(siteId)).sort((a, b) => (a.slug < b.slug ? -1 : 1));
    const entry = async (slug: string) =>
      (await entries()).find((e) => e.slug === slug) as ContentEntry;
    const edit = async (slug: string, title: string, actor = ada) =>
      over(sql, actor).updateContentEntry({ ...(await entry(slug)), title });
    const save = () => over(sql).recordSave(siteId, { actor: ada, reason: "agentMutation" });
    const newest = async () => {
      const s = await store.latestSnapshot(siteId);
      if (!s) throw new Error("no snapshot");
      return s;
    };
    const count = async () =>
      (
        await sql.get<{ n: number }>("SELECT count(*) AS n FROM snapshots WHERE site_id = ?", [
          siteId,
        ])
      )?.n;
    const starred = async () =>
      (await sql.get("SELECT 1 FROM site_dirty WHERE site_id = ? AND node_id = '*'", [siteId])) !==
      undefined;
    const current = async () =>
      expect((await newest()).nodes).toEqual(await store.currentNodeRefs(siteId));

    /** Puts another tree under the newest snapshot, as a bug would have written it. */
    const breakTree = async (change: (refs: TreeRef[]) => TreeRef[]) => {
      const { id } = await newest();
      const refs = (await store.snapshotRefs.treeRefs(id)) as TreeRef[];
      const built = await buildTree(change(refs), undefined);
      await sql.batch([
        ...bucketStatements(siteId, built, iso()),
        {
          sql: "UPDATE snapshots SET tree = ?, root = ? WHERE id = ?",
          params: [built.tree, built.root, id],
        },
      ]);
      return id;
    };
    const old = "0".repeat(64);

    it("repairs a tree that drifted once, says what was wrong, and leaves it as it was", async () => {
      const [first, second, third] = (await entries()) as [
        ContentEntry,
        ContentEntry,
        ContentEntry,
      ];
      const gone: TreeRef = ["ent_long0gone00001", "contentEntry", 3, old, 10];
      // The author of a change nobody marked is whoever wrote that version.
      await edit(second.slug, "By Ada");
      await save();
      now += 1000;
      const broken = await breakTree((refs) => [
        ...refs
          .filter((r) => r[0] !== first.id)
          .map((r): TreeRef => (r[0] === second.id ? [r[0], r[1], 1, old, r[4]] : r)),
        gone,
      ]);
      const wrong = (await newest()).nodes;
      const before = await count();

      const found = await check();
      expect(found).toEqual({
        siteId,
        state: "drift",
        head: broken,
        nodes: wrong.length,
        fresh: 2,
        drift: [
          { change: "added", kind: "contentEntry", count: 1, example: first.id },
          { change: "changed", kind: "contentEntry", count: 1, example: second.id },
          { change: "removed", kind: "contentEntry", count: 1, example: gone[0] },
        ],
        repair: { how: "snapshot", snapshotId: (await newest()).id },
      });
      const repair = await newest();
      expect(repair).toMatchObject({
        parentId: broken,
        actor: DRIFT_ACTOR,
        label: "Daily check: 3 nodes put right",
        summary: { added: 1, changed: 1, removed: 1 },
      });
      await current();
      expect(await starred()).toBe(false);
      expect((await store.getSnapshot(broken))?.nodes).toEqual(wrong);
      const history = await sql.all<{ node_id: string; actor: string }>(
        "SELECT node_id, actor FROM node_history WHERE snapshot_id = ?",
        [repair.id],
      );
      const by = Object.fromEntries(history.map((h) => [h.node_id, JSON.parse(h.actor).name]));
      expect(by).toMatchObject({ [second.id]: "Ada", [gone[0]]: "Unknown writer" });
      expect(Object.keys(by)).toHaveLength(3);
      expect(third.id in by).toBe(false);

      // The same day it is not asked again; the next day it is, about the repair, and all is well.
      now += 3_600_000;
      expect(await check()).toBeUndefined();
      now += DAY;
      expect(await check()).toMatchObject({ state: "same", head: repair.id });
      now += DAY;
      expect(await check()).toBeUndefined(); // no new snapshot
      expect(await count()).toBe((before ?? 0) + 1);
    });

    it("reads a tree with split buckets, and says when a record of one is gone", async () => {
      // One bucket over its limit: ids whose hash starts alike are too rare to make by hand, so the
      // manifest is written the way the builder splits it.
      const { id } = await newest();
      const refs = (await store.snapshotRefs.treeRefs(id)) as TreeRef[];
      const built = await buildTree(refs, undefined);
      const top = JSON.parse(built.tree) as {
        v: string;
        buckets: [string, string, number, number, number][];
      };
      const [leaf, ...rest] = top.buckets as [(typeof top.buckets)[0], ...typeof top.buckets];
      const sub = JSON.stringify({ buckets: [leaf], v: 1 });
      const tree = { ...top, buckets: [[leaf[0], "sub", leaf[2], leaf[3], 2], ...rest] };
      await sql.run(
        "INSERT INTO snapshot_buckets (site_id, hash, body, refs, bytes, created_at) VALUES (?, 'sub', ?, 1, 1, ?)",
        [siteId, sub, iso()],
      );
      await sql.run("UPDATE snapshots SET tree = ? WHERE id = ?", [JSON.stringify(tree), id]);
      expect(await compareNewestTree(sql, siteId)).toEqual({
        state: "same",
        head: id,
        nodes: refs.length,
      });
      for (const hash of [leaf[1], "sub"]) {
        await sql.run("DELETE FROM snapshot_buckets WHERE site_id = ? AND hash = ?", [
          siteId,
          hash,
        ]);
        expect(await check()).toEqual({ siteId, state: "unreadable", head: id, missing: 1 });
        now += DAY;
        await sql.run("UPDATE gc_state SET tree_checked = NULL");
      }
      expect(await starred()).toBe(false);
    });

    it("compares a snapshot from before trees by the list in its row", async () => {
      const s = await newest();
      await sql.run("UPDATE snapshots SET tree = NULL, root = NULL, body = ? WHERE id = ?", [
        JSON.stringify(s),
        s.id,
      ]);
      expect(await compareNewestTree(sql, siteId)).toMatchObject({ state: "same" });
      await sql.run("DELETE FROM nodes WHERE id = ?", [(await entry("third")).id]);
      expect(await compareNewestTree(sql, siteId)).toMatchObject({
        state: "drift",
        drift: [{ change: "removed", count: 1 }],
      });
    });

    it("leaves alone what the next snapshot reads in full", async () => {
      const article = (await entries()).find((e) => e.status === "published") as ContentEntry;
      await edit("second", "Waiting");
      expect(await compareNewestTree(sql, siteId)).toMatchObject({ state: "same" });
      // A release's snapshot is the live one with its items, not the working copy.
      await sql.run("UPDATE snapshots SET working = NULL WHERE id = ?", [(await newest()).id]);
      await sql.run("DELETE FROM nodes WHERE id = ?", [article.id]);
      expect(await check()).toEqual({ siteId, state: "skipped", why: "not_working" });
      await save();
      await current();
      now += DAY;
      await markWholeSites(sql, { siteId, at: iso() });
      await sql.run("DELETE FROM nodes WHERE id = ?", [(await entry("third")).id]);
      expect(await check()).toEqual({ siteId, state: "skipped", why: "whole_site_mark" });
    });

    /** What an older build does: statements that name their columns and know nothing of marks. */
    const olderBuild = {
      update: async (slug: string) => {
        const e = await entry(slug);
        const body = JSON.stringify({ ...e, title: "Old build", rev: e.rev + 1 });
        await sql.run("UPDATE nodes SET rev = rev + 1, hash = ?, body = ? WHERE id = ?", [
          `${"1".repeat(63)}2`,
          body,
          e.id,
        ]);
      },
      remove: async (slug: string) => {
        const { id } = await entry(slug);
        await sql.run("DELETE FROM nodes WHERE id = ?", [id]);
        return id;
      },
    };

    it("finds the node an older instance deleted without a snapshot (A7, self-host upgrades)", async () => {
      const id = await olderBuild.remove("third");
      const found = await check();
      expect(found).toMatchObject({
        state: "drift",
        drift: [{ change: "removed", kind: "contentEntry", count: 1, example: id }],
        repair: { how: "snapshot" },
      });
      await current();
      expect((await newest()).summary).toEqual({ added: 0, changed: 0, removed: 1 });
    });

    it("finds it after the site was checked, once a snapshot missed it", async () => {
      expect(await check()).toMatchObject({ state: "same" });
      now += 3_600_000;
      const deleted = await entry("third");
      await olderBuild.remove("third");
      // Until then the newest snapshot is right: it is older than the deletion.
      await edit("second", "New build");
      await save();
      // A snapshot patched from the marks (phase D) keeps the deleted node; this one is made so.
      await breakTree((refs) => [...refs, [deleted.id, "contentEntry", deleted.rev, old, 10]]);
      now += DAY;
      expect(await check()).toMatchObject({
        state: "drift",
        drift: [{ change: "removed", example: deleted.id }],
        repair: { how: "snapshot" },
      });
      await current();
    });

    it("does not call an older instance's update drift: its row is not stamped", async () => {
      await olderBuild.update("second");
      expect(await check()).toMatchObject({ state: "same" });
    });

    it("leaves a site over the plan's size to the next snapshot, and says so once", async () => {
      await olderBuild.remove("third");
      const before = await count();
      const small = { ...DRIFT_BUDGETS.free, repairNodes: 3 };
      expect(await check(sql, small)).toMatchObject({
        state: "drift",
        repair: { how: "next_snapshot", why: "too_large" },
      });
      expect(await count()).toBe(before);
      expect(await starred()).toBe(true);
      now += DAY;
      await sql.run("UPDATE gc_state SET tree_checked = NULL");
      expect(await check(sql, small)).toMatchObject({ state: "skipped", why: "whole_site_mark" });
      await edit("second", "Next");
      await save();
      await current();
      expect(await starred()).toBe(false);
    });

    it("does the same for a site with more unrecorded edits than a job may store", async () => {
      await olderBuild.remove("third");
      await edit("second", "Waiting");
      const budget = { ...DRIFT_BUDGETS.free, repairBodies: 0 };
      expect(await check(sql, budget)).toMatchObject({
        state: "drift",
        fresh: 1,
        repair: { how: "next_snapshot", why: "too_large" },
      });
      await save();
      await current();
    });

    it("a repair that fails or dies leaves the mark, and the next snapshot repairs", async () => {
      await olderBuild.remove("third");
      const failing = tapped(sql, (call, q) => {
        if (call === "batch" && q.includes("INSERT INTO snapshots")) throw new Error("D1 is away");
      });
      expect(await check(failing)).toMatchObject({
        state: "drift",
        repair: { how: "next_snapshot", why: "failed", error: "D1 is away" },
      });
      expect(await starred()).toBe(true);
      await edit("second", "Next");
      await save();
      await current();
    });

    it("asks a site whose check failed again the next hour, and goes on with the others", async () => {
      const other = await seedStarterSite(store, { name: "Other", slug: "other" });
      await store.createSnapshot(other.id, { actor: person, reason: "manual" });
      const failing = (id: string): SqlDriver => {
        return {
          ...tapped(sql, () => {}),
          async all<T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) {
            if (q.startsWith("WITH head") && p?.[0] === id) throw new Error("query timed out");
            return sql.all<T>(q, p);
          },
        };
      };
      const run = (driver: SqlDriver) =>
        runDriftCheck({
          sql: driver,
          blobs,
          budget: DRIFT_BUDGETS.paid,
          now: new Date(now),
          clock: () => now,
        });
      const states = (sites: readonly SiteCheck[]) =>
        Object.fromEntries(sites.map((s) => [s.siteId, s.state]));
      const r = await run(failing(siteId));
      expect(states(r.sites)).toEqual({ [siteId]: "failed", [other.id]: "skipped" });
      expect(r.more).toBe(false);
      now += 3_600_000;
      expect(states((await run(sql)).sites)).toEqual({ [siteId]: "same" });
    });

    it("counts a snapshot that a slow clock dated before the check as new", async () => {
      now += 10 * 60_000;
      expect(await check()).toMatchObject({ state: "same" });
      await edit("second", "Slow clock");
      const late = await over(sql).createSnapshot(siteId, { actor: ada, reason: "manual" });
      await sql.run("UPDATE snapshots SET created_at = ? WHERE id = ?", [
        iso(now - 5 * 60_000),
        late.id,
      ]);
      now += DAY;
      expect(await check()).toMatchObject({ state: "same", head: late.id });
    });

    /** What happens to the site while the check is under way. None of it is drift. */
    const rivals: Record<string, () => Promise<unknown>> = {
      "a save": async () => {
        await edit("second", `Saved ${now}`);
        await save();
      },
      "a save in Studio, without a snapshot": () => edit("second", `Typed ${now}`, person),
      "a snapshot of an edit that was waiting": save,
      "a deletion, with its snapshot": async () => {
        await over(sql, ada).deleteContentEntry(await entry("second"));
        await save();
      },
      "a new article and a publish": async () => {
        const s = over(sql, person);
        await s.createContentEntry({
          ...draft,
          slug: `new-${now}`,
          title: "New",
          siteId,
          author: person,
        } as never);
        const snap = await s.createSnapshot(siteId, { actor: person, reason: "publish" });
        await s.publish((await s.getSite(siteId)) as Site, snap.id);
      },
    };

    /** Before each round: an article to edit, an edit nobody recorded yet, and a site that is due. */
    const prepare = async () => {
      now += 1000;
      if (!(await entry("second")))
        await store.createContentEntry({
          ...draft,
          slug: "second",
          title: "Again",
          siteId,
          author: person,
        } as never);
      await save();
      await edit("third", `Waiting ${now}`);
      await sql.run("UPDATE gc_state SET tree_checked = NULL");
    };

    describe.each(Object.entries(rivals))("beside %s", (_, rival) => {
      it("reports no drift, whenever it happens", async () => {
        let n = 1;
        for (; n < 20; n++) {
          await prepare();
          const before = await count();
          let rivalled = 0;
          const tap = beforeCall(n, async () => {
            await rival();
            rivalled = ((await count()) ?? 0) - (before ?? 0);
          });
          const found = await check(tapped(sql, tap.before));
          expect(found?.state).toBe("same");
          expect(await count()).toBe((before ?? 0) + rivalled); // nothing of its own
          expect(await starred()).toBe(false);
          if (tap.calls < n) break;
        }
        expect(n).toBeGreaterThan(3); // the pick, the comparison and the write of its time
        expect(n).toBeLessThan(20);
      });

      it("reports a real drift once, and the history is right, whenever it happens", async () => {
        let n = 1;
        for (; n < 40; n++) {
          await prepare();
          await save();
          const gone: TreeRef = [
            `ent_gone${String(n).padStart(8, "0")}`,
            "contentEntry",
            1,
            old,
            9,
          ];
          await breakTree((refs) => [...refs, gone]);
          const tap = beforeCall(n, rival);
          const meter = new GcMeter(GC_BUDGETS.paid);
          const found = await check(meter.counted(tapped(sql, tap.before)));
          // What a run sets aside for a site (`run.ts`), and the two looks for the next one.
          expect(meter.statements).toBeLessThanOrEqual(4 + 16 + 1);
          // A snapshot that landed before the comparison has read every node: nothing was wrong.
          if (found?.state === "drift")
            expect(found.drift).toEqual([
              { change: "removed", kind: "contentEntry", count: 1, example: gone[0] },
            ]);
          else expect(n).toBeLessThan(3);
          // Whoever repaired it, one snapshot more and the newest one is the working copy.
          now += 1000;
          await edit("third", `After ${now}`);
          await save();
          await current();
          expect(await starred()).toBe(false);
          await sql.run("UPDATE gc_state SET tree_checked = NULL");
          expect((await check())?.state).toBe("same");
          if (tap.calls < n) break;
        }
        expect(n).toBeGreaterThan(8);
        expect(n).toBeLessThan(40);
      });
    });

    /** The comparison with other SQL; `applied` counts the places that changed. */
    const mutated = (changes: readonly (readonly [from: string, to: string])[]) => {
      const m = { applied: 0, sql: undefined as unknown as SqlDriver };
      m.sql = tapped(
        sql,
        () => {},
        (q) =>
          changes.reduce((out, [from, to]) => {
            m.applied += out.split(from).length - 1;
            return out.replaceAll(from, () => to);
          }, q),
      );
      return m;
    };

    // The marks and the stamp are asked twice: to decide whether anything drifted, and to name it.
    it.each([
      [
        "marks are not asked for",
        [
          [
            "EXISTS (SELECT 1 FROM site_dirty AS m WHERE m.site_id = ? AND m.node_id = r.id)",
            "? = ''",
          ],
          [
            "EXISTS (SELECT 1 FROM site_dirty AS m WHERE m.site_id = ? AND m.node_id = d.id)",
            "(? = '')",
          ],
        ],
        () => edit("second", "Typed"),
      ],
      [
        "an older build's row counts as stamped",
        [
          ["WHEN n.marked IS NOT n.hash THEN NULL", "WHEN 0 THEN NULL"],
          ["AND n.marked IS NOT n.hash", "AND 0"],
        ],
        () => olderBuild.update("second"),
      ],
      [
        "a site to be read in full is judged",
        [
          [
            "SELECT 1 FROM site_dirty WHERE site_id = ? AND node_id = '*'",
            "SELECT 1 FROM site_dirty WHERE site_id = ? AND 0",
          ],
        ],
        async () => {
          await markWholeSites(sql, { siteId, at: iso() });
          await olderBuild.remove("second");
        },
      ],
      [
        "any newest snapshot counts as the working copy",
        [["WHERE working = 1 AND", "WHERE"]],
        async () => {
          await sql.run("UPDATE snapshots SET working = NULL WHERE site_id = ?", [siteId]);
          await olderBuild.remove("second");
        },
      ],
    ] as const)("calls right things drift when %s", async (_, changes, write) => {
      await write();
      expect((await compareNewestTree(sql, siteId)).state).not.toBe("drift");
      const mutant = mutated(changes);
      expect((await compareNewestTree(mutant.sql, siteId)).state).toBe("drift");
      expect(mutant.applied).toBe(changes.length);
    });

    it("calls a save drift when the snapshot and the nodes are read apart", async () => {
      // The statement with the newest snapshot of an earlier read, and a save in between.
      const { id } = await newest();
      await rivals["a save"]?.();
      expect((await compareNewestTree(sql, siteId)).state).toBe("same");
      const apart = mutated([
        [
          "FROM snapshots WHERE site_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
          `FROM snapshots WHERE site_id = ? AND id = '${id}'`,
        ],
      ]);
      expect(await compareNewestTree(apart.sql, siteId)).toMatchObject({
        state: "drift",
        drift: [{ change: "changed", kind: "contentEntry", count: 1 }],
      });
      expect(apart.applied).toBe(1);
    });
  });
}

// The rows of `nodes` and the trees are put in and out by hand, which the oracle would refuse.
driftSuite(SQLITE_LABEL, sqliteBackend(false));
onMiniflare("the daily check of the newest snapshot (#943)", () =>
  driftSuite(D1_LABEL, d1Backend()),
);
