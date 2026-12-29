/**
 * The head guard, dropped marks and retries of snapshots (RFC-0059, amendment A2 to A5, #942), on
 * SQLite and D1: two writers raced at every storage call of a snapshot, writers interleaved call by
 * call, and each protection taken away in turn. On SQLite the oracle (`marks-oracle.ts`) asks after
 * every batch; `consistent` asks the same of the end state on both.
 */
import type { Actor, ContentEntry, Page, Site, SnapshotV1 } from "@cloudhal/core-contracts";
import type { BlobStore, SqlDriver } from "@cloudhal/storage";
import { createTableReset, onMiniflare } from "@cloudhal/storage/testing";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { markWholeSites, WHOLE_SITE_HOLD_MS } from "../src/node-marks.ts";
import { ReleaseService } from "../src/releases.ts";
import { seedStarterSite } from "../src/seed.ts";
import { deleteSiteData } from "../src/site-delete.ts";
import { afterNewest, timeAfter } from "../src/snapshot-insert.ts";
import { UNKNOWN_WRITER } from "../src/store/snapshot-authors.ts";
import {
  Contention,
  GUARDED_FOR_MS,
  SNAPSHOT_COUNTS,
  type SnapshotWaits,
} from "../src/store/snapshot-retry.ts";
import { SiteGraphStore } from "../src/store.ts";
import { exportSite, importSite } from "../src/sync.ts";
import type { StoreFactory } from "../src/testing.ts";
import { HandoffDriver } from "../src/testing-handoff.ts";
import {
  type Before,
  beforeCall,
  headReadLast,
  interleaved,
  isSnapshot,
  prng,
  SQL_MUTANTS,
  tapped,
  virtualWaits,
} from "./snapshot-race.ts";
import { D1_LABEL, d1Backend, SQLITE_LABEL, sqliteBackend } from "./store-backends.ts";

const person: Actor = { kind: "human", id: "user_guard000001", name: "Halil" };
const agents: Actor[] = [1, 2, 3, 4].map((n) => ({
  kind: "agent",
  id: `agent_guard00000${n}`,
  name: `Desk ${n}`,
}));
const [ada, bob] = agents as [Actor, Actor];
const T0 = Date.UTC(2026, 11, 28, 12, 0, 0);

const second = {
  collection: "posts",
  slug: "second",
  locale: "en",
  status: "draft",
  title: "Second",
  body: { format: "markdown", value: "# Second" },
  fields: {},
  tags: [],
};

type Row = {
  id: string;
  parent_id: string | null;
  created_at: string;
  working: number | null;
  published: number | null;
};

function guardSuite(
  label: string,
  factory: StoreFactory,
  { sqlite, dirtySet }: { sqlite: boolean; dirtySet: boolean },
): void {
  const how = `${label}${dirtySet ? ", dirty set on (#944)" : ""}`;
  describe(`snapshots on the newest one (#942): ${how}`, { timeout: 120_000 }, () => {
    let sql: SqlDriver;
    let blobs: BlobStore;
    let now = T0;
    let store: SiteGraphStore;
    let siteId = "";
    const reset = createTableReset();
    const quiet = virtualWaits().waits;

    const over = (
      driver: SqlDriver,
      o: { actor?: Actor; waits?: SnapshotWaits; now?: () => number } = {},
    ) =>
      new SiteGraphStore({
        sql: driver,
        blobs,
        now: () => new Date(o.now?.() ?? now),
        actor: o.actor,
        snapshotWaits: o.waits ?? quiet,
        dirtySet,
      });

    beforeEach(async () => {
      ({ sql, blobs } = await factory.create());
      now = T0;
      store = over(sql);
      await reset(sql, () => store.init());
      siteId = (await seedStarterSite(store, { name: "Guard", slug: "guard" })).id;
      await store.createContentEntry({
        ...second,
        siteId,
        author: person,
      } as never);
      // Without the new site's hold, a snapshot drops everything, as an hour later.
      await sql.run("UPDATE site_dirty SET at = ? WHERE node_id = '*'", [
        new Date(now).toISOString(),
      ]);
      now += 1000;
      await store.createSnapshot(siteId, { actor: person, reason: "manual" });
      now += 1000;
    });
    afterEach(() => vi.restoreAllMocks());
    afterAll(() => factory.dispose?.());

    /** The starter's article first: it is published, so a release may hold it. */
    const posts = async () => {
      const key = (e: ContentEntry) => `${e.slug === "hello-world" ? 0 : 1}${e.id}`;
      return (await store.listContentEntries(siteId)).sort((a, b) => (key(a) < key(b) ? -1 : 1));
    };
    const site = async () => (await store.getSite(siteId)) as Site;
    const post = async () => (await posts())[0] as ContentEntry;
    const page = async (path: string) =>
      (await store.listPages(siteId)).find((p) => p.path === path) as Page;
    const edit = async (s: SiteGraphStore, id: string, title: string) => {
      const e = (await s.getContentEntry(id)) as ContentEntry;
      return s.updateContentEntry({ ...e, title });
    };
    const save = (actor: Actor) => ({ actor, reason: "agentMutation" }) as const;
    const rows = () =>
      sql.all<Row>(
        "SELECT id, parent_id, created_at, working, published FROM snapshots WHERE site_id = ? ORDER BY created_at, rowid",
        [siteId],
      );
    const marks = async () =>
      (
        await sql.all<{ node_id: string }>(
          "SELECT node_id FROM site_dirty WHERE site_id = ? ORDER BY node_id",
          [siteId],
        )
      ).map((m) => m.node_id);

    /** Invariants 1, 3 and 4 of the site as it is now; what is wrong. */
    const wrong = async (): Promise<string[]> => {
      const out: string[] = [];
      const all = await rows();
      for (const [i, r] of all.entries()) {
        const before = all[i - 1];
        if (r.parent_id !== (before?.id ?? null)) out.push(`${r.id} is not on ${before?.id}`);
        if (before && r.created_at <= before.created_at) out.push(`${r.id} is no later`);
      }
      const marked = new Set(await marks());
      const working = all.filter((r) => r.working === 1).at(-1);
      if (marked.has("*") || !working) return out;
      const refs = (await store.snapshotRefs.refs(working.id)) ?? [];
      const tree = new Map(refs.map((r) => [r.id, r.hash]));
      const nodes = await store.currentNodeRefs(siteId);
      for (const n of nodes)
        if (tree.get(n.id) !== n.hash && !marked.has(n.id)) out.push(`${n.id} is lost`);
      const here = new Set(nodes.map((n) => n.id));
      for (const id of tree.keys()) if (!here.has(id) && !marked.has(id)) out.push(`${id} is back`);
      return out;
    };
    const consistent = async () => expect(await wrong()).toEqual([]);
    const actorOf = async (id: string) => {
      const row = await sql.get<{ actor: string }>(
        "SELECT actor FROM node_history WHERE node_id = ? ORDER BY created_at DESC LIMIT 1",
        [id],
      );
      return row && (JSON.parse(row.actor) as Actor);
    };

    /** What another writer does while `ada`'s snapshot of `mine` is under way. */
    const rivals: Record<string, (mine: string, other: string) => Promise<unknown>> = {
      "the same article again, with its snapshot": async (mine) => {
        await edit(over(sql, { actor: bob }), mine, "Newer");
        await over(sql).recordSave(siteId, save(bob));
      },
      "the same article again, without one": (mine) =>
        edit(over(sql, { actor: bob }), mine, "Newer"),
      "another article, with its snapshot": async (_, other) => {
        await edit(over(sql, { actor: bob }), other, "Other");
        await over(sql).recordSave(siteId, save(bob));
      },
      "the article deleted, with a snapshot": async (mine) => {
        const s = over(sql, { actor: bob });
        const e = (await s.getContentEntry(mine)) as ContentEntry;
        await s.deleteContentEntry(e);
        await s.recordSave(siteId, save(bob));
      },
      "an import of the site as it was": async () => {
        const bundle = await exportSite({ sql, blobs }, siteId);
        await importSite({ sql, blobs }, bundle, { mode: "replace", actor: bob });
      },
      "a publish": async () => {
        const s = over(sql, { actor: person });
        const snap = await s.createSnapshot(siteId, { actor: person, reason: "publish" });
        await s.publish(await site(), snap.id);
      },
    };

    describe.each(Object.entries(rivals))("beside %s", (_, rival) => {
      it.each(["createSnapshot", "recordSave"] as const)(
        "%s keeps one line of history and every change, whenever it happens",
        async (method) => {
          let n = 1;
          for (; n < 40; n++) {
            const [mine, other] = await posts();
            if (!mine || !other) throw new Error("the starter has two articles");
            await edit(over(sql, { actor: ada }), mine.id, `Mine ${n}`);
            const tap = beforeCall(n, () => rival(mine.id, other.id));
            const a = over(tapped(sql, tap.before), { actor: ada });
            const made = await a[method](siteId, save(ada));
            await consistent();
            const known = (await rows()).map((r) => r.id);
            expect(known).toContain(made.id);
            now += 1000;
            await store.createSnapshot(siteId, { actor: person, reason: "manual" });
            await consistent();
            expect((await marks()).filter((m) => m !== "*")).toEqual([]);
            if (tap.calls < n) break;
            if ((await posts()).length < 2)
              await store.createContentEntry({
                ...second,
                siteId,
                slug: `again-${n}`,
                author: person,
              } as never);
            now += 1000;
          }
          expect(n).toBeGreaterThan(dirtySet ? 3 : 4); // raced at each call of an undisturbed snapshot
          expect(n).toBeLessThan(40);
        },
      );
    });

    /** Whether some place for the rival shows the mutant: `sweep` makes the first writer's store. */
    const caught = async (
      rival: (mine: string, other: string) => Promise<unknown>,
      mutate: (race: () => Promise<unknown>, n: number) => SqlDriver,
    ): Promise<boolean> => {
      for (let n = 1; n < 12; n++) {
        const [mine, other] = (await posts()) as [ContentEntry, ContentEntry];
        try {
          await edit(over(sql, { actor: ada }), mine.id, `Mine ${n}`);
          const a = over(
            mutate(() => rival(mine.id, other.id), n),
            { actor: ada },
          );
          await a.createSnapshot(siteId, save(ada));
        } catch (e) {
          // The oracle, on SQLite, after the very batch.
          if (/no mark names it|was the newest|still the newest/.test(String(e))) return true;
          if (!String(e).includes("the process died")) throw e;
        }
        if ((await wrong()).length > 0) return true;
        now += 1000;
      }
      return false;
    };
    const again = rivals["the same article again, with its snapshot"] as (
      mine: string,
      other: string,
    ) => Promise<unknown>;

    /** Lands a snapshot that is not the working copy, as a release's: marks stay. */
    const landOther = async (id: string) => {
      const last = (await store.latestSnapshot(siteId)) as SnapshotV1;
      const row = { ...last, id, createdAt: new Date(now).toISOString() };
      await sql.batch([
        afterNewest(row, undefined, { published: 0, working: null, where: { sql: "1" } }),
      ]);
    };
    const mutantRivals: Record<string, typeof again> = {
      "marks dropped by node alone": rivals["the same article again, without one"] as typeof again,
      "marks dropped by a snapshot that missed": () => landOther("snap_other000001"),
    };

    it.each(Object.entries(SQL_MUTANTS))("notices %s", async (name, change) => {
      let applied = 0;
      const counted = (q: string) => {
        const out = change(q);
        if (out !== q) applied++;
        return out;
      };
      const found = await caught(mutantRivals[name] ?? again, (race, n) => {
        if (!name.includes("missed")) return tapped(sql, beforeCall(n, race).before, counted);
        // The writer dies after the try that missed, before the next one puts it right.
        let tried = 0;
        const before: Before = async (call, q) => {
          if (tried > 0) throw new Error("the process died");
          if (call !== "batch" || !isSnapshot(q)) return;
          tried++;
          await race();
        };
        return tapped(sql, before, counted);
      });
      expect(applied).toBeGreaterThan(0);
      expect(found).toBe(true);
    });

    it("notices the head read last", async () => {
      const [mine, other] = (await posts()) as [ContentEntry, ContentEntry];
      const { driver, order } = await headReadLast(
        sql,
        (d) => over(d).createSnapshot(siteId, { actor: person, reason: "manual" }),
        () => again(mine.id, other.id),
      );
      await edit(over(sql, { actor: ada }), mine.id, "Mine");
      const landed = over(driver, { actor: ada })
        .createSnapshot(siteId, save(ada))
        .then(() => wrong());
      // Ada's older version is on top of Bob's, and nothing says so.
      if (sqlite) await expect(landed).rejects.toThrow("no mark names it");
      else expect(await landed).toEqual([`${mine.id} is lost`]);
      expect(order).toEqual(["nodes", "the other snapshot", "head", "nodes answered"]);
      expect(await wrong()).toEqual([`${mine.id} is lost`]);
    });

    it("writers interleaved call by call lose nothing and name the right author", async () => {
      const seeds = sqlite ? 25 : 3;
      const before = { ...SNAPSHOT_COUNTS };
      for (let seed = 1; seed <= seeds; seed++) {
        const random = prng(seed);
        const all = await posts();
        const known = (await rows()).length;
        await interleaved(
          random,
          agents.map((actor, i) => async (turn) => {
            const waits: SnapshotWaits = { ...quiet, sleep: turn.sleep, random };
            const s = over(tapped(sql, turn.before, undefined, turn.after), { actor, waits });
            const about = await page("/about");
            for (let k = 0; k < 2; k++) {
              if (i < 2) await edit(s, (all[i] as ContentEntry).id, `${seed}.${k} by ${i}`);
              else if (i === 2)
                await s.updatePage({
                  ...((await s.getPage(about.id)) as Page),
                  title: `${seed}.${k}`,
                });
              else
                await s.createRedirect({
                  siteId,
                  from: `/old-${seed}-${k}`,
                  to: "/about",
                  status: 301,
                  match: "exact",
                  reason: "manual",
                } as never);
              await s.recordSave(siteId, save(actor));
            }
          }),
        );
        await consistent();
        expect(await marks()).toEqual([]);
        expect((await rows()).length - known).toBeLessThanOrEqual(8);
        for (const i of [0, 1])
          expect(await actorOf((all[i] as ContentEntry).id)).toEqual(agents[i]);
        expect(await actorOf((await page("/about")).id)).toEqual(agents[2]);
        now += 1000;
      }
      // The schedules did race.
      expect(SNAPSHOT_COUNTS.retries - before.retries).toBeGreaterThanOrEqual(seeds);
      expect(SNAPSHOT_COUNTS.merged - before.merged).toBeGreaterThanOrEqual(seeds);
    });

    it("a save another snapshot recorded writes none and answers that one", async () => {
      const e = await post();
      await edit(over(sql, { actor: ada }), e.id, "By Ada");
      const taken = await store.createSnapshot(siteId, { actor: bob, reason: "manual" });
      const before = { ...SNAPSHOT_COUNTS };
      const got = await store.recordSave(siteId, save(ada));
      expect(got.id).toBe(taken.id);
      expect(got).not.toHaveProperty("nodes");
      expect((await rows()).at(-1)?.id).toBe(taken.id);
      expect(SNAPSHOT_COUNTS.merged).toBe(before.merged + 1);
      // Bob took it, Ada wrote it.
      expect(await actorOf(e.id)).toEqual(ada);
      expect(await actorOf((await page("/about")).id)).toEqual(person);
    });

    it("a change without a writer: the snapshot's, the history's, or nobody's", async () => {
      const e = await post();
      const about = await page("/about");
      const first = await sql.get<{ hash: string; body: string }>(
        "SELECT hash, body FROM nodes WHERE id = ?",
        [about.id],
      );
      await edit(store, e.id, "Nobody said");
      await over(sql, { actor: ada }).updatePage({ ...about, title: "Second" });
      await store.createSnapshot(siteId, save(bob));
      expect(await actorOf(e.id)).toEqual(bob);
      expect(await actorOf(about.id)).toEqual(ada);
      // An older build brings the first version back, and writes one nobody knows.
      now += 1000;
      await sql.run("UPDATE nodes SET hash = ?, body = ? WHERE id = ?", [
        first?.hash ?? "",
        first?.body ?? "",
        about.id,
      ]);
      const unknown = "f".repeat(64);
      await sql.run("UPDATE nodes SET hash = ? WHERE id = ?", [unknown, e.id]);
      await store.createSnapshot(siteId, save(bob));
      expect(await actorOf(about.id)).toEqual(person);
      expect(await actorOf(e.id)).toEqual(UNKNOWN_WRITER);
    });

    it("an older build's write over a mark: the mark goes, and the version it named may come back", async () => {
      const e = await post();
      await edit(over(sql, { actor: ada }), e.id, "Marked");
      const marked = await sql.get<{ hash: string }>("SELECT hash FROM nodes WHERE id = ?", [e.id]);
      const other = "e".repeat(64);
      await sql.run("UPDATE nodes SET hash = ? WHERE id = ?", [other, e.id]);
      await store.createSnapshot(siteId, save(bob));
      expect(await marks()).toEqual([]);
      const stamp = () =>
        sql.get<{ hash: string; marked: string }>("SELECT hash, marked FROM nodes WHERE id = ?", [
          e.id,
        ]);
      expect(await stamp()).toEqual({ hash: other, marked: other });
      // Stamped as recorded, so the older build's next write is recognised, whatever it brings back.
      await sql.run("UPDATE nodes SET hash = ? WHERE id = ?", [marked?.hash ?? "", e.id]);
      expect(await stamp()).toEqual({ hash: marked?.hash, marked: other });
    });

    describe("losing every time", () => {
      /** A store before each of whose guarded tries another snapshot lands. */
      const loser = (waits: SnapshotWaits, each: () => Promise<unknown>) =>
        over(
          tapped(sql, async (name, q) => {
            if (name === "batch" && isSnapshot(q) && q.includes("LIMIT 1) IS ?")) await each();
          }),
          { actor: ada, waits },
        );

      it("a snapshot of its own row goes in without the guard after two seconds", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const { waits, slept, advance } = virtualWaits();
        const e = await post();
        await edit(over(sql, { actor: ada }), e.id, "Mine");
        const rival = over(sql, { actor: bob });
        const before = { ...SNAPSHOT_COUNTS };
        let others = 0;
        const made = await loser(waits, async () => {
          others++;
          advance(300); // what a try takes
          await rival.createSnapshot(siteId, { actor: bob, reason: "manual" });
        }).createSnapshot(siteId, { actor: ada, reason: "manual", label: "Before launch" });
        expect(others).toBeGreaterThan(2);
        for (const ms of slept) expect(ms).toBeLessThanOrEqual(400);
        expect(slept.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(GUARDED_FOR_MS);
        const all = await rows();
        // On the newest one, last, and what came back says so.
        expect(all.at(-1)).toMatchObject({ id: made.id, working: 0, parent_id: made.parentId });
        expect(made.parentId).toBe(all.at(-2)?.id);
        expect(made.createdAt).toBe(all.at(-1)?.created_at);
        expect(await store.getSnapshot(made.id)).toEqual(made);
        expect(SNAPSHOT_COUNTS).toEqual({
          merged: before.merged,
          retries: before.retries + others,
          unguarded: before.unguarded + 1,
        });
        expect(warn).toHaveBeenCalledTimes(1);
        await consistent();
        expect(await sql.all("SELECT * FROM snapshot_recorder")).toEqual([]);
      });

      it("such a snapshot drops no mark, and the next one takes them", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const { waits, advance } = virtualWaits();
        const e = await post();
        await edit(over(sql, { actor: ada }), e.id, "Mine");
        let n = 0;
        await loser(waits, async () => {
          advance(1000);
          n++;
          // As a release's: a snapshot that is not the working copy, so Ada's mark stays.
          await landOther(`snap_rival0000${n}`);
        }).recordSave(siteId, save(ada));
        expect((await rows()).at(-1)?.working).toBe(0);
        expect(await marks()).toEqual([e.id]);
        await store.createSnapshot(siteId, save(bob));
        expect(await marks()).toEqual([]);
        expect(await actorOf(e.id)).toEqual(ada);
        await consistent();
      });
    });

    describe("the recorder", () => {
      const recorder = () =>
        sql.get<{ holder: string }>("SELECT holder FROM snapshot_recorder WHERE site_id = ?", [
          siteId,
        ]);
      const held = (until: string) =>
        sql.run("INSERT INTO snapshot_recorder VALUES (?, 'snap_someoneelse', ?)", [siteId, until]);
      /** Ada's save, beaten once by a snapshot read before her write. */
      const beaten = (waits: SnapshotWaits, first: () => Promise<unknown>) => {
        let done = false;
        return over(
          tapped(sql, async (name, q) => {
            if (done || name !== "batch" || !isSnapshot(q)) return;
            done = true;
            await first();
          }),
          { actor: ada, waits },
        );
      };
      /** Leaves Ada's mark, as a snapshot read before her write does. */
      const early = () => landOther("snap_early000001");

      it("a save that lost takes the row, and it goes with the snapshot", async () => {
        const e = await post();
        await edit(over(sql, { actor: ada }), e.id, "Mine");
        const { waits, slept } = virtualWaits();
        let during: unknown;
        const s = over(
          tapped(sql, async (name, q) => {
            if (name !== "batch" || !isSnapshot(q)) return;
            during = await recorder();
            if (!during) await early();
          }),
          { actor: ada, waits },
        );
        const made = await s.recordSave(siteId, save(ada));
        expect(during).toBeDefined();
        expect(slept).toEqual([]); // nobody else was recording
        expect(await recorder()).toBeUndefined();
        expect((await rows()).at(-1)?.id).toBe(made.id);
        await consistent();
      });

      it("the others wait for it and write no snapshot of their own", async () => {
        const e = await post();
        await edit(over(sql, { actor: ada }), e.id, "Mine");
        const v = virtualWaits();
        let theirs: SnapshotV1 | undefined;
        const waits: SnapshotWaits = {
          ...v.waits,
          sleep: async (ms) => {
            await v.waits.sleep(ms);
            theirs ??= await store.createSnapshot(siteId, { actor: bob, reason: "manual" });
          },
        };
        const s = beaten(waits, async () => {
          await early();
          await held("2999-01-01T00:00:00.000Z");
        });
        const got = await s.recordSave(siteId, save(ada));
        expect(got.id).toBe(theirs?.id);
        expect(v.slept).toHaveLength(1);
        expect((await rows()).at(-1)?.id).toBe(got.id);
      });

      it("one that died lapses, and a snapshot of its own row never waits for one", async () => {
        const e = await post();
        await edit(over(sql, { actor: ada }), e.id, "Mine");
        const v = virtualWaits();
        const lapsed = beaten(v.waits, async () => {
          await early();
          await held("2020-01-01T00:00:00.000Z");
        });
        await lapsed.recordSave(siteId, save(ada));
        expect(v.slept).toEqual([]);
        expect((await rows()).at(-1)?.working).toBe(1);
        await sql.run("DELETE FROM snapshots WHERE id = 'snap_early000001'");
        await sql.run("UPDATE snapshots SET parent_id = NULL WHERE site_id = ?", [siteId]);
        await held("2999-01-01T00:00:00.000Z");
        const w = virtualWaits();
        const own = beaten(w.waits, early);
        await own.createSnapshot(siteId, { actor: ada, reason: "manual" });
        expect(w.slept).toHaveLength(1);
        expect((await rows()).at(-1)?.working).toBe(1);
      });
    });

    describe("the whole-site mark", () => {
      const star = () =>
        sql.get<{ hash: string; at: string; actor: string | null }>(
          "SELECT hash, at, actor FROM site_dirty WHERE site_id = ? AND node_id = '*'",
          [siteId],
        );
      const snap = () => store.createSnapshot(siteId, { actor: person, reason: "manual" });

      it("stays while it is held, then goes with the next snapshot", async () => {
        await markWholeSites(sql, {
          siteId,
          at: new Date(now).toISOString(),
          holdMs: WHOLE_SITE_HOLD_MS,
        });
        now += WHOLE_SITE_HOLD_MS - 1;
        await snap();
        expect(await star()).toBeDefined();
        now += 1;
        await snap();
        expect(await star()).toBeUndefined();
      });

      it("a hold that ends while the snapshot is under way does not go with it", async () => {
        // An older build may delete a node between this snapshot's read and the end of the hold.
        await markWholeSites(sql, { siteId, at: new Date(now).toISOString(), holdMs: 1000 });
        const slow = over(
          tapped(sql, (name, q) => {
            if (name === "batch" && isSnapshot(q)) now += 1000;
          }),
        );
        await slow.createSnapshot(siteId, { actor: person, reason: "manual" });
        expect(await star()).toBeDefined();
      });

      it("one set again while the snapshot is under way stays", async () => {
        const at = () => new Date(now).toISOString();
        await markWholeSites(sql, { siteId, at: at() });
        const old = await star();
        const s = over(
          tapped(sql, async (name, q) => {
            if (name === "batch" && isSnapshot(q)) await markWholeSites(sql, { siteId, at: at() });
          }),
        );
        await s.createSnapshot(siteId, { actor: person, reason: "manual" });
        const left = await star();
        expect(left).toBeDefined();
        expect(left?.hash).not.toBe(old?.hash);
      });

      it("a new site starts with one, and a deploy's leaves an import's author", async () => {
        const made = await seedStarterSite(store, { name: "New", slug: "new" });
        const mark = await sql.get<{ at: string; actor: null }>(
          "SELECT at, actor FROM site_dirty WHERE site_id = ? AND node_id = '*'",
          [made.id],
        );
        expect(mark).toEqual({
          at: new Date(now + WHOLE_SITE_HOLD_MS).toISOString(),
          actor: null,
        });
        const bundle = await exportSite({ sql, blobs }, siteId);
        await edit(store, (await post()).id, "Changed");
        await importSite({ sql, blobs }, bundle, { mode: "replace", actor: ada });
        const imported = await star();
        await markWholeSites(sql, { at: new Date(now).toISOString() });
        const after = await star();
        expect(after?.hash).not.toBe(imported?.hash);
        expect(JSON.parse(after?.actor ?? "null")).toEqual(ada);
        expect(
          await sql.get("SELECT at FROM site_dirty WHERE site_id = ? AND node_id = '*'", [made.id]),
        ).toEqual({ at: mark?.at });
      });
    });

    describe("the other writers", () => {
      const service = (graph: SiteGraphStore) =>
        new ReleaseService({ graph, now: () => new Date(now) });
      /** A release of `id`, approved and due tomorrow: the node is held until then. */
      const scheduled = async (id: string) => {
        const { release } = await service(store).create({
          siteId,
          set: [id],
          createdBy: person,
          when: { at: new Date(now + 86_400_000).toISOString() },
        });
        const by = { id: person.id, name: "Halil" };
        const approval = { kind: "person", by, at: new Date(now).toISOString() } as const;
        const expectedRev = release.rev;
        await service(store).schedule(siteId, release.id, { expectedRev, approval });
        return (await service(store).get(siteId, release.id)).release;
      };

      it("a release takes no guard: its parent is the snapshot that landed meanwhile", async () => {
        const live = await store.createSnapshot(siteId, { actor: person, reason: "publish" });
        await store.publish(await site(), live.id);
        now += 1000;
        const [e, other] = (await posts()) as [ContentEntry, ContentEntry];
        await edit(over(sql, { actor: ada }), e.id, "Released");
        const release = await scheduled(e.id);
        let saved = "";
        const s = over(
          tapped(sql, async (name, q) => {
            if (saved || name !== "batch" || !q.includes("INSERT INTO snapshots (")) return;
            saved = "under way";
            await edit(over(sql, { actor: bob }), other.id, "Beside it");
            saved = (await store.recordSave(siteId, save(bob))).id;
          }),
        );
        now += 1000;
        const by = { id: person.id, name: "Halil" };
        await service(s).publishNow(siteId, release.id, { expectedRev: release.rev, by });
        const last = (await rows()).at(-1);
        expect(last).toMatchObject({ parent_id: saved, published: 1, working: null });
        const read = await store.getSnapshot(last?.id ?? "");
        expect(read).toMatchObject({ parentId: saved, createdAt: last?.created_at });
        await consistent();
      });

      it("after a publish the site alone waits: its pointer is newer than the snapshot, and marked", async () => {
        const snap = await store.createSnapshot(siteId, { actor: ada, reason: "publish" });
        const before = await site();
        now += 1000;
        await over(sql, { actor: person }).publish(before, snap.id);
        const refs = new Map((await store.currentNodeRefs(siteId)).map((r) => [r.id, r]));
        const behind = snap.nodes.filter((r) => refs.get(r.id)?.hash !== r.hash);
        expect(behind.map((r) => r.id)).toEqual([siteId]);
        expect(refs.size).toBe(snap.nodes.length);
        // Nothing but the pointer: a snapshot cannot hold that it is the published one.
        const { rev: _r, updatedAt: _u, publishedSnapshotId, ...rest } = await site();
        const { rev, updatedAt: _v, publishedSnapshotId: _p, ...was } = before;
        expect(publishedSnapshotId).toBe(snap.id);
        expect(rest).toEqual(was);
        const mark = await sql.all(
          "SELECT node_id, hash, actor FROM site_dirty WHERE site_id = ?",
          [siteId],
        );
        const hash = refs.get(siteId)?.hash;
        expect(mark).toEqual([{ node_id: siteId, hash, actor: JSON.stringify(person) }]);
        // The next snapshot, whoever takes it, records the publish under the one who did it.
        const next = await store.createSnapshot(siteId, { actor: bob, reason: "manual" });
        expect(next.nodes.find((r) => r.id === siteId)).toMatchObject({ rev: rev + 1, hash });
        expect(await actorOf(siteId)).toEqual(person);
        expect(await marks()).toEqual([]);
        await consistent();
      });

      it("a publish with held nodes is no copy of the working copy and drops nothing", async () => {
        const live = await store.createSnapshot(siteId, { actor: person, reason: "publish" });
        await store.publish(await site(), live.id);
        const [e, other] = (await posts()) as [ContentEntry, ContentEntry];
        await edit(over(sql, { actor: ada }), e.id, "Scheduled");
        await scheduled(e.id);
        await edit(over(sql, { actor: ada }), other.id, "Now");
        const held = await marks();
        const snap = await store.createSnapshot(siteId, { actor: person, reason: "publish" });
        expect((await rows()).at(-1)).toMatchObject({ id: snap.id, working: 0 });
        expect(await marks()).toEqual(held);
        await store.createSnapshot(siteId, { actor: person, reason: "manual" });
        expect((await marks()).filter((m) => m === e.id || m === other.id)).toEqual([]);
        await consistent();
      });

      it("a site deleted under a snapshot is not found, and nothing comes back", async () => {
        const s = over(
          tapped(sql, async (name, q) => {
            if (name === "batch" && isSnapshot(q)) await deleteSiteData({ sql, blobs }, siteId);
          }),
        );
        await expect(
          s.createSnapshot(siteId, { actor: person, reason: "manual" }),
        ).rejects.toMatchObject({ name: "NotFoundError" });
        for (const table of ["snapshots", "site_dirty", "node_history", "snapshot_recorder"])
          expect(await sql.all(`SELECT 1 FROM ${table} WHERE site_id = ?`, [siteId])).toEqual([]);
      });
    });

    describe("a batch D1 lost the answer of (#324)", () => {
      const mine = async () => {
        await edit(over(sql, { actor: ada }), (await post()).id, "Mine");
        return (await rows()).length;
      };

      it.each(["before", "after"] as const)("%s it applied: one snapshot", async (when) => {
        const known = await mine();
        const d = new HandoffDriver(sql);
        d.arm(when);
        const made = await over(d).recordSave(siteId, save(ada));
        expect(d.shots).toBe(1);
        const all = await rows();
        expect(all.length).toBe(known + 1);
        expect(all.at(-1)).toMatchObject({ id: made.id, working: 1 });
        expect(await marks()).toEqual([]);
        await consistent();
      });

      it("lost, and another one landed meanwhile: tried again on that one", async () => {
        const known = await mine();
        const other = (await posts())[1] as ContentEntry;
        const d = new HandoffDriver(sql);
        d.arm("before", async () => {
          await edit(over(sql, { actor: bob }), other.id, "Theirs");
          await store.createSnapshot(siteId, { actor: bob, reason: "manual" });
        });
        await over(d).createSnapshot(siteId, { actor: ada, reason: "manual" });
        expect((await rows()).length).toBe(known + 2);
        await consistent();
      });

      it("it lands after it was looked for: that is the snapshot, and there is no second", async () => {
        const known = await mine();
        let late: (() => Promise<unknown>) | undefined;
        const d: SqlDriver = {
          ...tapped(sql, () => {}),
          batch: async (s) => {
            if (!isSnapshot(s[0]?.sql ?? "")) return sql.batch(s);
            if (!late) {
              late = () => sql.batch(s);
              throw Object.assign(new Error("D1_ERROR: Network connection lost."), {
                cause: new Error("Network connection lost."),
              });
            }
            await late();
            return sql.batch(s);
          },
        };
        const made = await over(d).createSnapshot(siteId, { actor: ada, reason: "manual" });
        const all = await rows();
        expect(all.length).toBe(known + 1);
        expect(all.at(-1)?.id).toBe(made.id);
        expect(await store.getSnapshot(made.id)).toEqual(made);
        await consistent();
      });
    });

    it("a clock behind the newest snapshot, or without milliseconds, still makes the newest", async () => {
      for (const at of [
        "2027-06-01T10:00:00.000Z",
        "2027-06-01T10:00:01Z",
        "2027-06-01T10:00:02.5Z",
        "2027-06-01T12:00:03+02:00",
      ]) {
        const last = (await rows()).at(-1) as Row;
        await sql.run("UPDATE snapshots SET created_at = ? WHERE id = ?", [at, last.id]);
        const next = await store.createSnapshot(siteId, { actor: person, reason: "manual" });
        expect(next.createdAt > at).toBe(true);
        expect(next.createdAt).toBe(
          timeAfter(new Date(now).toISOString(), { id: last.id, createdAt: at }),
        );
        // The statement that reads the head itself agrees.
        await sql.run("UPDATE snapshots SET created_at = ? WHERE id = ?", [at, next.id]);
        const id = `snap_clock${String(Date.parse(at)).slice(-8)}`;
        await sql.batch([
          afterNewest({ ...next, id, createdAt: new Date(now).toISOString() }, undefined, {
            published: 0,
            working: null,
            where: { sql: "1" },
          }),
        ]);
        const row = (await rows()).at(-1);
        expect(row).toMatchObject({ id, parent_id: next.id, created_at: next.createdAt });
        await sql.run("DELETE FROM snapshots WHERE id = ?", [id]);
        await sql.run("UPDATE snapshots SET created_at = ? WHERE id = ?", [
          next.createdAt,
          next.id,
        ]);
      }
      expect(timeAfter("2026-01-01T00:00:00.000Z", undefined)).toBe("2026-01-01T00:00:00.000Z");
    });
  });
}

for (const dirtySet of [false, true]) {
  guardSuite(SQLITE_LABEL, sqliteBackend(), { sqlite: true, dirtySet });
  onMiniflare("snapshots on the newest one (#942)", () =>
    guardSuite(D1_LABEL, d1Backend(), { sqlite: false, dirtySet }),
  );
}

describe("the waits after a miss (A4)", () => {
  it("grow to 400 ms, random below that, and end two seconds after the first miss", async () => {
    const full = virtualWaits();
    const c = new Contention(full.waits);
    expect(c.spent).toBe(false);
    c.miss();
    while (!c.spent) await c.wait();
    expect(full.slept).toEqual([50, 100, 200, 400, 400, 400, 400, 50]);
    const half = virtualWaits(() => 0.5);
    const d = new Contention(half.waits);
    d.miss();
    for (let i = 0; i < 4; i++) await d.wait();
    expect(half.slept).toEqual([25, 50, 100, 200]);
  });
});
