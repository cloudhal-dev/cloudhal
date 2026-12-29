/**
 * An older build and one with the dirty set on, on one site at once (RFC-0059, amendment A7, #944;
 * number 4 of the list before phase F). The older one is raw statements (`old-build.ts`): it writes,
 * deletes and snapshots without a mark, a stamp or `working`. Interleaved storage call by storage
 * call, the history may only keep a node the older build deleted, and the daily check (#943) finds
 * and repairs that.
 */
import type { Actor, ContentEntry } from "@cloudhal/core-contracts";
import type { BlobStore, SqlDriver } from "@cloudhal/storage";
import { createTableReset, onMiniflare } from "@cloudhal/storage/testing";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { compareNewestTree } from "../src/drift/compare.ts";
import { DRIFT_BUDGETS, runDriftCheck } from "../src/drift/run.ts";
import { ConflictError } from "../src/errors.ts";
import { markWholeSites, WHOLE_SITE_HOLD_MS } from "../src/node-marks.ts";
import { seedStarterSite } from "../src/seed.ts";
import { SNAPSHOT_READS } from "../src/store/snapshot-patch.ts";
import { SiteGraphStore } from "../src/store.ts";
import type { StoreFactory } from "../src/testing.ts";
import { OldBuild } from "./old-build.ts";
import { interleaved, prng, type Turn, tapped, virtualWaits } from "./snapshot-race.ts";
import { D1_LABEL, d1Backend, SQLITE_LABEL, sqliteBackend } from "./store-backends.ts";

const person: Actor = { kind: "human", id: "user_mixed000001", name: "Halil" };
const ada: Actor = { kind: "agent", id: "agent_mixed000001", name: "Ada" };
const save = { actor: ada, reason: "agentMutation" } as const;
const T0 = Date.UTC(2026, 11, 28, 12, 0, 0);
const DAY = 24 * 3_600_000;

function mixedSuite(label: string, factory: StoreFactory, seeds: number): void {
  describe(`an older build beside the dirty set (#944): ${label}`, { timeout: 180_000 }, () => {
    let sql: SqlDriver;
    let blobs: BlobStore;
    let now = T0;
    let store: SiteGraphStore;
    let siteId = "";
    const reset = createTableReset();
    const iso = () => new Date(now).toISOString();
    const over = (driver: SqlDriver, waits = virtualWaits().waits) =>
      new SiteGraphStore({
        sql: driver,
        blobs,
        now: () => new Date(now),
        actor: ada,
        dirtySet: true,
        snapshotWaits: waits,
      });
    const entry = (slug: string) => ({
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
    });

    beforeEach(async () => {
      ({ sql, blobs } = await factory.create());
      now = T0;
      store = over(sql);
      await reset(sql, () => store.init());
      siteId = (await seedStarterSite(store, { name: "Mixed", slug: "mixed" })).id;
      for (let i = 0; i < 12; i++) await store.createContentEntry(entry(`first-${i}`) as never);
      // The hour after a deploy is over: from here on only the stamps and the marks speak.
      await sql.run("UPDATE site_dirty SET at = ? WHERE node_id = '*'", [iso()]);
      now += 1000;
      await store.createSnapshot(siteId, { actor: person, reason: "manual" });
      now += 1000;
    });
    afterAll(() => factory.dispose?.());

    /** What the newest snapshot has wrong, node by node. */
    const wrong = async () => {
      const last = await store.latestSnapshot(siteId);
      const tree = new Map((last?.nodes ?? []).map((n) => [n.id, n.hash]));
      const nodes = await store.currentNodeRefs(siteId);
      const here = new Set(nodes.map((n) => n.id));
      return {
        lost: nodes.filter((n) => tree.get(n.id) !== n.hash).map((n) => n.id),
        kept: [...tree.keys()].filter((id) => !here.has(id)),
      };
    };
    const check = async () => {
      now += DAY;
      const { sites } = await runDriftCheck({
        sql,
        blobs,
        budget: DRIFT_BUDGETS.paid,
        now: new Date(now),
        clock: () => now,
      });
      return sites[0];
    };
    /** The build under test: writes, deletes and saves. */
    const current = async (s: SiteGraphStore, random: () => number, name: string) => {
      for (let i = 0; i < 4; i++) {
        const roll = random();
        const entries = await s.listContentEntries(siteId);
        const at = entries[Math.floor(random() * entries.length)] as ContentEntry;
        try {
          if (roll < 0.25) await s.createContentEntry(entry(`${name}-${i}`) as never);
          else if (roll < 0.4) await s.deleteContentEntry(at);
          else await s.updateContentEntry({ ...at, title: `${name}.${i}` });
        } catch (e) {
          // The other build was there first; the tool would read again.
          if (!(e instanceof ConflictError)) throw e;
        }
        await s.recordSave(siteId, save);
      }
    };
    const older = async (
      driver: SqlDriver,
      random: () => number,
      o: { name: string; deleted: string[] },
    ) => {
      const old = new OldBuild(driver, blobs, iso);
      for (let i = 0; i < 4; i++) {
        const rows = await driver.all<{ id: string }>(
          "SELECT id FROM nodes WHERE site_id = ? AND kind = 'contentEntry' ORDER BY id",
          [siteId],
        );
        const at = rows[Math.floor(random() * rows.length)]?.id as string;
        const roll = random();
        if (roll < 0.3) {
          o.deleted.push(at);
          await old.remove(at);
        } else if (roll < 0.55) await old.snapshot(siteId);
        else if (roll < 0.7)
          await old.insert(at, {
            id: `entry_${`${o.name}${i}`.padStart(20, "0")}`,
            key: `${o.name}${i}`.toLowerCase(),
          });
        else await old.update(at, `${o.name}.${i}`);
      }
    };

    it("keeps at most what the older build deleted, until the daily check", async () => {
      let drifted = 0;
      let clean = 0;
      let deletions = 0;
      const { patched } = SNAPSHOT_READS;
      for (let seed = 1; seed <= seeds; seed++) {
        const random = prng(seed);
        const deleted: string[] = [];
        await interleaved(random, [
          ...["a", "b"].map((name) => async (turn: Turn) => {
            const waits = { ...virtualWaits().waits, sleep: turn.sleep, random };
            const s = over(tapped(sql, turn.before, undefined, turn.after), waits);
            await current(s, random, `new-${seed}-${name}`);
          }),
          async (turn) => {
            const driver = tapped(sql, turn.before, undefined, turn.after);
            await older(driver, random, { name: `OLD${seed}X`, deleted }).catch((e: unknown) => {
              // A node it was about to change is gone.
              if (!/no node/.test(String(e))) throw e;
            });
          },
        ]);
        now += 1000;
        // Whatever is still marked or unstamped is recorded; what is left is what nobody can see.
        await store.recordOwn(siteId, save);
        const { lost, kept } = await wrong();
        expect(lost, `seed ${seed}`).toEqual([]);
        expect(
          kept.filter((id) => !deleted.includes(id)),
          `seed ${seed}`,
        ).toEqual([]);
        deletions += deleted.length;

        const found = await check();
        if (kept.length > 0) {
          drifted++;
          expect(found, `seed ${seed}`).toMatchObject({
            state: "drift",
            drift: [{ change: "removed", kind: "contentEntry", count: kept.length }],
            repair: { how: "snapshot" },
          });
        } else {
          clean++;
          expect(found?.state, `seed ${seed}`).toBe("same");
        }
        expect(await wrong(), `seed ${seed}`).toEqual({ lost: [], kept: [] });
        now += 1000;
        // The repair's own `*` is gone, so the next seed starts with patches again.
        await store.recordOwn(siteId, save);
        expect((await compareNewestTree(sql, siteId)).state).toBe("same");
        for (let i = 0; i < 4; i++)
          await store.createContentEntry(entry(`more-${seed}-${i}`) as never);
        now += 1000;
      }
      // How much the seeds covered: ids are random, so a few seeds may hold next to no deletion.
      if (seeds > 5) {
        expect(deletions).toBeGreaterThan(seeds / 2);
        expect(SNAPSHOT_READS.patched - patched).toBeGreaterThan(seeds * 3);
        expect(Math.min(drifted, clean)).toBeGreaterThan(2);
      }
    });

    it("misses a deletion by the older build alone, until the daily check or a full read", async () => {
      const rows = await store.listContentEntries(siteId);
      const [gone, other] = rows as [ContentEntry, ContentEntry];
      await new OldBuild(sql, blobs, iso).remove(gone.id);
      await store.updateContentEntry({ ...other, title: "By the new build" });
      await store.recordSave(siteId, save);
      expect(await wrong()).toEqual({ lost: [], kept: [gone.id] });
      expect(await check()).toMatchObject({
        state: "drift",
        drift: [{ change: "removed", count: 1, example: gone.id }],
        repair: { how: "snapshot" },
      });
      expect(await wrong()).toEqual({ lost: [], kept: [] });
    });

    it("misses nothing in the hour after a deploy", async () => {
      const [gone] = (await store.listContentEntries(siteId)) as [ContentEntry];
      const holdMs = WHOLE_SITE_HOLD_MS;
      await markWholeSites(sql, { siteId, at: iso(), holdMs });
      await store.recordSave(siteId, save);
      now += holdMs - 1000;
      await new OldBuild(sql, blobs, iso).remove(gone.id);
      await store.recordOwn(siteId, save);
      expect(await wrong()).toEqual({ lost: [], kept: [] });
    });
  });
}

// Not watched by `marks-oracle.ts`: a deletion without a mark is what this is about.
mixedSuite(SQLITE_LABEL, sqliteBackend(false), 60);
onMiniflare("an older build beside the dirty set (#944)", () =>
  mixedSuite(D1_LABEL, d1Backend(), 4),
);
