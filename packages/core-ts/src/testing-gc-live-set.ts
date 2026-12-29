/**
 * #910: the body step reads its live set once a run. A body named after that read is caught by the
 * `deleting` UPDATE, in every way it can be named; what could name one without being seen is kept
 * out by the lease. Reads are counted in the statements that reach the driver, never in time.
 * Called by `gcRaceSuite` (better-sqlite3, D1, Durable Object SQLite).
 */
import type { BlobStore, SqlDriver, SqlStatement, SqlValue } from "@cloudhal/storage";
import { describe, expect, it } from "vitest";
import { isGcGuardError } from "./errors.ts";
import { parseGcModes } from "./gc/mode.ts";
import { bodyPolicy, LIVE_BODIES } from "./gc/policies.ts";
import { GC_BUDGETS, type GcBudget } from "./gc/state.ts";
import { type GcRunResult, runGc } from "./gc/sweep.ts";
import { nodeBodyKey } from "./node-bodies.ts";
import { ReleaseService } from "./releases.ts";
import { exportSite, importSite } from "./sync.ts";
import { agedBlobs } from "./testing-gc.ts";
import { DAY, person, SquashWorld } from "./testing-squash-kit.ts";
import type { SuiteContext } from "./testing-taxonomy.ts";

type NodeRow = { id: string; hash: string; rev: number; body: string };

/** Every body is past the grace, whatever clock stamped it. */
const OLD = Object.assign(new Map<string, Date>(), { get: () => new Date(0) });
const bytes = (s: string) => new TextEncoder().encode(s);

/** `sql`, with the text of every statement in `seen`. */
function recording(sql: SqlDriver, seen: string[]): SqlDriver {
  const note = <T>(q: string, run: () => T): T => {
    seen.push(q);
    return run();
  };
  return {
    name: sql.name,
    get: <T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) =>
      note(q, () => sql.get<T>(q, p)),
    all: <T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) =>
      note(q, () => sql.all<T>(q, p)),
    run: (q: string, p?: readonly SqlValue[]) => note(q, () => sql.run(q, p)),
    batch: (s: readonly SqlStatement[]) => {
      seen.push(...s.map((x) => x.sql));
      return sql.batch(s);
    },
    exec: (q: string) => sql.exec(q),
    close: async () => {},
  };
}

/** Statements that read the live set: into memory, and inside a statement on the marks. */
const liveReads = (seen: readonly string[]) => {
  const reads = seen.filter((q) => q.includes(LIVE_BODIES));
  const sets = reads.filter((q) => q.startsWith("SELECT hash FROM (")).length;
  return { sets, rechecks: reads.length - sets };
};

/** `blobs` listed `size` keys a page; `hook` runs before the page that holds its key is answered. */
function paged(
  blobs: BlobStore,
  size: number,
  hook?: { key: string; run: () => Promise<void> },
): BlobStore {
  const aged = agedBlobs(blobs, OLD);
  let fired = false;
  return new Proxy(aged, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target) as unknown;
      if (prop !== "listPage" || !target.listPage) return value;
      const list = target.listPage.bind(target);
      return async (prefix: string, o?: Parameters<typeof list>[1]) => {
        const page = await list(prefix, { ...o, limit: Math.min(size, o?.limit ?? size) });
        if (hook && !fired && page.objects.some((x) => x.key === hook.key)) {
          fired = true;
          await hook.run();
        }
        return page;
      };
    },
  });
}

export function gcLiveSetSuite(ctx: SuiteContext): void {
  describe("#910 one live set a run of the body step", () => {
    const sql = () => ctx.sql();
    const pair = () => ({ sql: sql(), blobs: ctx.blobs() });
    const has = async (key: string) => ((await ctx.blobs().head(key)) ?? null) !== null;
    const node = async (id: string) =>
      (await sql().get<NodeRow>("SELECT id, hash, rev, body FROM nodes WHERE id = ?", [
        id,
      ])) as NodeRow;
    /** The working copy put at a version (as a writer restoring it would leave it). */
    const put = (v: NodeRow) =>
      sql().run("UPDATE nodes SET hash = ?, rev = ?, body = ?, marked = NULL WHERE id = ?", [
        v.hash,
        v.rev,
        v.body,
        v.id,
      ]);

    /**
     * A page whose version `a` nothing names, its body stored, the working copy at `b`; and two
     * dead bodies that sort before every other, so that a run has read its live set by the time it
     * lists the body of `a`.
     */
    async function world(slug: string) {
      const w = await SquashWorld.make(ctx, slug);
      w.now = Date.now();
      await w.snapshot();
      const page = await w.page();
      const edited = await w.store.updatePage({ ...page, title: "Version A" });
      const a = await node(page.id);
      await w.store.updatePage({ ...edited, title: "Version B" });
      const b = await node(page.id);
      const key = nodeBodyKey(w.siteId, a.hash);
      const first = [0, 1].map((n) => nodeBodyKey(w.siteId, `${n}`.padStart(64, "0")));
      await ctx.blobs().put(key, bytes(a.body));
      for (const k of first) await ctx.blobs().put(k, bytes("{}"));
      return { w, a, b, key, first };
    }
    type Made = Awaited<ReturnType<typeof world>>;

    /** One run of the body step a day later, a body a page, `hook` before the page of `key`. */
    async function run(
      { w, key }: Pick<Made, "w" | "key">,
      hook?: () => Promise<void>,
      o: { mode?: "on" | "report"; size?: number; budget?: GcBudget } = {},
    ) {
      const seen: string[] = [];
      let setsBefore: number | undefined;
      const r: GcRunResult = await runGc({
        sql: recording(sql(), seen),
        blobs: paged(ctx.blobs(), o.size ?? 1, {
          key,
          run: async () => {
            setsBefore = liveReads(seen).sets;
            await hook?.();
          },
        }),
        modes: parseGcModes(`off,bodies:${o.mode ?? "on"}`),
        budget: o.budget ?? GC_BUDGETS.paid,
        siteId: w.siteId,
        now: new Date(w.now + 2 * DAY),
      });
      return { r, step: r.report?.steps.bodies, seen, setsBefore, ...liveReads(seen) };
    }

    const pin = ({ w, a }: Made) =>
      new ReleaseService({ graph: w.store, now: () => new Date(w.now) }).create({
        siteId: w.siteId,
        set: [a.id],
        createdBy: person,
      });
    const item = async ({ w }: Made, hashes: { target?: string; base?: string }) => {
      const at = new Date(w.now).toISOString();
      const id = `rel_${w.siteId.slice(-8)}`;
      await sql().batch([
        {
          sql: `INSERT INTO releases (id, site_id, state, hash, created_by, rev, created_at, updated_at)
VALUES (?, ?, 'canceled', ?, ?, 1, ?, ?)`,
          params: [id, w.siteId, "0".repeat(64), person.id, at, at],
        },
        {
          sql: `INSERT INTO release_items (release_id, site_id, node_id, op, node_kind, target_rev, target_hash, base_rev, base_hash, deps, held)
VALUES (?, ?, 'entry_01HZX8K3Q9CD', 'update', 'entry', 2, ?, 1, ?, '[]', 0)`,
          params: [id, w.siteId, hashes.target ?? null, hashes.base ?? null],
        },
      ]);
    };

    /** Each way a version becomes live: the real writers, then each source of the set alone. */
    const ways: Record<string, (m: Made) => Promise<unknown>> = {
      "a draft edit": ({ a }) => put(a),
      "a snapshot, the draft gone on since": async ({ w, a, b }) => {
        await put(a);
        await w.snapshot();
        await put(b);
      },
      "a release's pin, the draft gone on since": async (m) => {
        await put(m.a);
        await pin(m);
        await put(m.b);
      },
      "a tree record alone": ({ w, a }) =>
        sql().run(
          "INSERT INTO snapshot_buckets (site_id, hash, body, refs, bytes, created_at, blobs) VALUES (?, ?, ?, 1, 1, ?, 1)",
          [
            w.siteId,
            "f".repeat(64),
            JSON.stringify({ refs: [[a.id, "page", a.rev, a.hash]] }),
            new Date(w.now).toISOString(),
          ],
        ),
      "a release item's target alone": (m) => item(m, { target: m.a.hash }),
      "a release item's base alone": (m) => item(m, { base: m.a.hash }),
      "a history row alone": ({ w, a }) =>
        sql().run(
          "INSERT INTO node_history (site_id, node_id, snapshot_id, kind, change, rev, hash, reason, actor, created_at) VALUES (?, ?, 'snap_folded', 'page', 'updated', ?, ?, 'manual', '{}', ?)",
          [w.siteId, a.id, a.rev, a.hash, new Date(w.now).toISOString()],
        ),
    };

    it.each(Object.entries(ways))("a body named between two pages stays: %s", async (_, name) => {
      const m = await world("live-between");
      const { step, setsBefore, sets, rechecks } = await run(m, async () => {
        await name(m);
      });
      expect(setsBefore).toBe(1);
      // The two dead bodies went; the UPDATE found the third live and dropped its mark.
      expect(step).toMatchObject({ candidates: 2, deleted: 2, kept: 1, done: true });
      expect({ sets, rechecks }).toEqual({ sets: 1, rechecks: 3 });
      expect(await has(m.key)).toBe(true);
      expect(await sql().get("SELECT 1 AS x FROM gc_objects WHERE key = ?", [m.key])).toBeFalsy();
    });

    it("nothing named it: the same body goes", async () => {
      const m = await world("live-control");
      const { step } = await run(m);
      expect(step).toMatchObject({ candidates: 3, deleted: 3, kept: 0 });
      expect(await has(m.key)).toBe(false);
    });

    it("a rollback between two pages keeps what it goes back to", async () => {
      const m = await world("live-rollback");
      const { w } = m;
      await put(m.a);
      const old = await w.snapshot({ actor: person, reason: "publish" });
      await w.store.publish(await w.site(), old.id);
      await put(m.b);
      const live = await w.snapshot({ actor: person, reason: "publish" });
      await w.store.publish(await w.site(), live.id);
      const { step } = await run(m, async () => {
        await w.store.rollback(await w.site(), old.id, person);
      });
      // (The rollback stores the site's new version. Listed by a later page, and here as old as the
      // rest, it is a body the set does not know: the UPDATE keeps it.)
      expect(step).toMatchObject({ candidates: 2, deleted: 2 });
      expect((await w.site()).publishedSnapshotId).toBe(old.id);
      expect(await has(m.key)).toBe(true);
    });

    /** A bundle whose latest snapshot names `a`, taken before the site forgot that snapshot. */
    async function forgotten(m: Made) {
      await put(m.a);
      const s = await m.w.snapshot({ actor: person, reason: "manual" });
      const bundle = await exportSite(pair(), m.w.siteId);
      await sql().run("DELETE FROM snapshots WHERE id = ?", [s.id]);
      await sql().run("DELETE FROM node_history WHERE snapshot_id = ?", [s.id]);
      await sql().run(
        `DELETE FROM snapshot_buckets WHERE site_id = ? AND hash NOT IN (
  SELECT json_extract(e.value, '$[1]') FROM snapshots s, json_each(s.tree, '$.buckets') e WHERE s.site_id = ?)`,
        [m.w.siteId, m.w.siteId],
      );
      await put(m.b);
      return { bundle, snapshotId: s.id };
    }
    const known = async (id: string) =>
      Boolean(await sql().get("SELECT 1 AS x FROM snapshots WHERE id = ?", [id]));

    it("an import between two pages is refused, and names nothing", async () => {
      const m = await world("live-import");
      const { bundle, snapshotId } = await forgotten(m);
      let said: unknown;
      const { step } = await run(m, async () => {
        said = await importSite(pair(), bundle, { mode: "replace" }).catch((e: unknown) => e);
      });
      // The raw failure: the API and MCP map it to `gc_in_progress`.
      expect(isGcGuardError(said)).toBe(true);
      expect(await known(snapshotId)).toBe(false);
      expect(step).toMatchObject({ deleted: 3, kept: 0 });
    });

    it("an import that took over a run's lease keeps its bodies: the run deletes nothing more", async () => {
      const m = await world("live-hold");
      const { bundle, snapshotId } = await forgotten(m);
      const { step } = await run(m, async () => {
        await sql().run("UPDATE gc_state SET lease_until = ? WHERE site_id = ?", [
          new Date(0).toISOString(),
          m.w.siteId,
        ]);
        await importSite(pair(), bundle, { mode: "replace" });
      });
      expect(await known(snapshotId)).toBe(true);
      expect(step?.deleted).toBe(2);
      expect(await has(m.key)).toBe(true);
    });

    it("no squash and no second sweep runs between two pages", async () => {
      const m = await world("live-lease");
      const later = new Date(m.w.now + 2 * DAY);
      let squash: unknown;
      let second: unknown;
      await run(m, async () => {
        squash = await m.w.squash({ now: later });
        second = await runGc({ ...pair(), siteId: m.w.siteId, now: later });
      });
      expect(squash).toMatchObject({ busy: true, folded: 0 });
      expect(second).toMatchObject({ busy: true });
    });

    it("the live set is read once a run, however many pages it lists", async () => {
      const m = await world("live-count");
      expect(await run(m, undefined, { mode: "report", size: 1000 })).toMatchObject({
        sets: 1,
        rechecks: 1,
      });
      expect(await run(m, undefined, { mode: "report" })).toMatchObject({ sets: 1, rechecks: 3 });
      await run(m);
      // Nothing left to collect: a page costs no statement at all.
      const pages = await run(m);
      const page = await run(m, undefined, { size: 1000 });
      expect(pages.step?.examined).toBeGreaterThan(3);
      expect(pages).toMatchObject({ sets: 1, rechecks: 0 });
      expect(pages.r.statements).toBe(page.r.statements);
    });

    it("a resumed cursor goes on with a set of its own", async () => {
      const m = await world("live-resume");
      const one = { budget: { ...GC_BUDGETS.paid, objects: 1 } };
      const first = await run(m, undefined, one);
      expect(first).toMatchObject({ sets: 1, step: { deleted: 1 }, r: { more: true } });
      await put(m.a);
      let last = first;
      for (let i = 0; i < 100 && last.r.more; i++) {
        last = await run(m, undefined, one);
        expect(last.sets).toBeLessThanOrEqual(1);
      }
      // Not a candidate the UPDATE kept: the later run's set already held it.
      expect(last.step).toMatchObject({ deleted: 2, kept: 0, done: true });
      expect(await has(m.key)).toBe(true);
    });

    /** A pass under way whose last run died between the `deleting` UPDATE and the delete of `a`. */
    async function crashed(slug: string) {
      const m = await world(slug);
      await run(m, undefined, { budget: { ...GC_BUDGETS.paid, objects: 1 } });
      await sql().run(
        "INSERT INTO gc_objects (site_id, kind, key, state, marked_at) VALUES (?, 'body', ?, 'deleting', ?)",
        [m.w.siteId, m.key, new Date(m.w.now).toISOString()],
      );
      return m;
    }

    it("a row a crashed run left `deleting` is checked again before its body goes", async () => {
      const named = await crashed("live-crash-named");
      const { setsBefore, step } = await run(named, async () => {
        await put(named.a);
      });
      expect(setsBefore).toBe(1);
      expect(step).toMatchObject({ deleted: 2, kept: 1 });
      expect(await has(named.key)).toBe(true);
    });

    it("a row a crashed run left `deleting`, still dead, is finished by the resumed pass", async () => {
      const m = await crashed("live-crash-dead");
      expect((await run(m)).step).toMatchObject({ deleted: 3, kept: 0 });
      expect(await has(m.key)).toBe(false);
    });

    it("a site with more live bodies than fit in memory is judged in SQL, page by page", async () => {
      const m = await world("live-large");
      const seen: string[] = [];
      const c = { ...pair(), sql: recording(sql(), seen), siteId: m.w.siteId, now: m.w.now };
      const keys = [m.key, nodeBodyKey(m.w.siteId, m.b.hash)];
      const small = bodyPolicy(c, 2);
      expect([...(await small.dead(keys))]).toEqual([m.key]);
      await put(m.a);
      expect([...(await small.dead(keys))]).toEqual([keys[1]]);
      expect(seen.filter((q) => q.includes(LIVE_BODIES))).toHaveLength(3);
      // At the cap itself the set is held.
      seen.length = 0;
      const n = (
        await sql().get<{ n: number }>(
          `SELECT count(*) AS n FROM (${LIVE_BODIES}) WHERE hash IS NOT NULL`,
          Array(5).fill(m.w.siteId),
        )
      )?.n as number;
      const exact = bodyPolicy(c, n);
      for (let i = 0; i < 2; i++) expect([...(await exact.dead(keys))]).toEqual([keys[1]]);
      expect(seen.filter((q) => q.includes(LIVE_BODIES))).toHaveLength(1);
    });
  });
}
