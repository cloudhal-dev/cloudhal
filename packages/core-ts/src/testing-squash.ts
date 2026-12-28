/**
 * RFC-0059 §4.4 (#677): the opt-in squash. What folds into what, what never does, the races with a
 * publish, an approval and a release, the lease, budgets and crashes, and what the sweep may then
 * collect. The pure grouping rules are in `test/squash-rules.test.ts`. Called by
 * `describeSiteGraphStore` (better-sqlite3, D1, Durable Object SQLite).
 */
import { isValid } from "@cloudhal/core-contracts";
import type { SqlStatement } from "@cloudhal/storage";
import { describe, expect, it } from "vitest";
import { SnapshotSquashedError } from "./errors.ts";
import { GC_BUDGETS } from "./gc/state.ts";
import { headNodeBody } from "./node-bodies.ts";
import { nodeHistory } from "./node-history.ts";
import { isRevertRefusal, revertTarget } from "./node-revert.ts";
import { foldStatements } from "./squash/fold.ts";
import { runSquash } from "./squash/run.ts";
import { DAY, MINUTE, person, robot, SquashWorld } from "./testing-squash-kit.ts";
import { racingDriver, type SuiteContext } from "./testing-taxonomy.ts";

export function squashSuite(ctx: SuiteContext): void {
  describe("RFC-0059 §4.4 snapshot squash", () => {
    const sql = () => ctx.sql();
    const make = (slug: string, after?: string) => SquashWorld.make(ctx, slug, after);
    const approval = (w: SquashWorld, id: string, input: unknown, status = "pending") =>
      sql().run(
        "INSERT INTO approvals (id, site_id, tool, args_hash, input, actor_kind, actor_id, prompt, state_hash, status, created_at, expires_at) VALUES (?, ?, 'rollback', 'x', ?, 'agent', 'agent_desk0001', 'p', 's', ?, 't', 't')",
        [id, w.siteId, JSON.stringify(input), status],
      );
    const release = (w: SquashWorld, id: string, outcome: unknown): SqlStatement => ({
      sql: "INSERT INTO releases (id, site_id, state, hash, outcome, created_by, rev, created_at, updated_at) VALUES (?, ?, 'published', 'h', ?, '{}', 0, 't', 't')",
      params: [id, w.siteId, JSON.stringify(outcome)],
    });
    /** `ids` folded into the last one, with the lease a run would hold; how many went. */
    const fold = async (w: SquashWorld, ids: readonly string[], after = "P30D") => {
      const token = "squash_test";
      await sql().run("INSERT OR IGNORE INTO gc_state (site_id) VALUES (?)", [w.siteId]);
      await sql().run("UPDATE gc_state SET lease_token = ?, lease_until = 'z' WHERE site_id = ?", [
        token,
        w.siteId,
      ]);
      const r = await sql().batch(
        foldStatements({
          siteId: w.siteId,
          token,
          after,
          now: new Date(w.now),
          target: ids.at(-1) as string,
          members: ids.slice(0, -1),
        }),
      );
      await sql().run(
        "UPDATE gc_state SET lease_token = NULL, lease_until = NULL WHERE site_id = ?",
        [w.siteId],
      );
      return r[1]?.changes;
    };

    it("folds an agent's session into its last snapshot and keeps every header", async () => {
      const w = await make("fold");
      const [a, b, c] = (await w.edits("One", "Two", "Three")) as [string, string, string];
      const before = await w.row(a);
      expect(await w.squash()).toMatchObject({ folded: 0, more: false }); // too young
      w.now += 31 * DAY;
      expect(await w.squash()).toEqual({ siteId: w.siteId, folded: 2, targets: 1, more: false });
      expect(await w.into(a, b, c)).toEqual([c, c, null]);
      const after = await w.row(a);
      expect(after).toMatchObject({ root: before.root, node_count: before.node_count });
      expect(JSON.parse(after.body)).toEqual({ ...JSON.parse(before.body), squashedInto: c });
      const served = await w.store.snapshotRefs.served(a);
      expect(isValid("snapshot", served)).toBe(true);
      expect(served).toMatchObject({
        schemaVersion: 2,
        squashedInto: c,
        label: expect.any(String),
      });
      // Nothing more on a second pass, nor when the bookkeeping row is lost.
      w.now += 2 * DAY;
      expect(await w.squash()).toMatchObject({ folded: 0 });
      await sql().run("DELETE FROM gc_state WHERE site_id = ?", [w.siteId]);
      expect(await w.squash()).toMatchObject({ folded: 0 });
      expect(await w.into(a, b, c)).toEqual([c, c, null]);
    });

    it("does nothing on a site without the setting", async () => {
      const w = await make("off");
      const ids = await w.edits("One", "Two");
      await w.setting(undefined);
      w.now += 400 * DAY;
      expect(await w.squash()).toEqual({ folded: 0, targets: 0, more: false });
      expect(await w.into(...ids)).toEqual([null, null]);
    });

    it("never folds what someone took, named, published, scheduled or rolled back to", async () => {
      const w = await make("never");
      const kept: string[] = [];
      const between = async (id: string) => {
        kept.push(id);
        await w.edits(`After ${kept.length}`, `And ${kept.length}`);
      };
      await w.edits("One", "Two");
      await between((await w.snapshot({ reason: "manual", actor: person })).id);
      await between((await w.snapshot({ reason: "import" })).id);
      await between((await w.snapshot({ label: "Before the redesign" })).id);
      await between((await w.snapshot({ label: "update_page by Someone Else" })).id);
      await between((await w.snapshot({ metadata: { "cloudhal.migration.id": "x" } })).id);
      const live = await w.edit("Live");
      await w.store.publish(await w.site(), live.id);
      await between(live.id);
      const newer = await w.edit("Newer");
      await w.store.publish(await w.site(), newer.id);
      await between(newer.id);
      const back = await w.store.rollback(await w.site(), live.id, person);
      await between(back.snapshot.id);
      const unknown = await w.edit("An older version wrote it");
      await sql().run("UPDATE snapshots SET published = NULL WHERE id = ?", [unknown.id]);
      await between(unknown.id);
      w.now += 31 * DAY;
      const r = await w.squash();
      expect(await w.into(...kept)).toEqual(kept.map(() => null));
      expect(r.folded).toBeGreaterThanOrEqual(kept.length); // the pairs between them did fold
    });

    it("keeps a snapshot an approval, a release, a run or a migration names, whatever its state", async () => {
      const w = await make("named");
      const ids = await w.edits("One", "Two", "Three", "Four", "Five", "Six", "Seven");
      const [pending, rejected, based, ran, migrated] = ids as string[];
      await approval(w, `apr_${w.siteId}1`, { siteId: w.siteId, snapshotId: pending });
      await approval(w, `apr_${w.siteId}2`, { deep: [{ id: rejected }] }, "rejected");
      await sql().batch([release(w, `rel_${w.siteId}`, { baseSnapshotId: based })]);
      await sql().run(
        "INSERT INTO schedule_runs (id, site_id, subject_kind, subject_id, occurrence_at, state, outcome, attempt, rev, created_at, updated_at) VALUES (?, ?, 'automation', ?, 't', 'done', ?, 1, 0, 't', 't')",
        [`run_${w.siteId}`, w.siteId, w.siteId, JSON.stringify({ snapshotId: ran })],
      );
      await w.snapshot({ reason: "manual", metadata: { "cloudhal.migration.id": migrated ?? "" } });
      w.now += 31 * DAY;
      expect((await w.squash()).folded).toBe(1);
      expect(await w.into(...ids)).toEqual([null, null, null, null, null, ids[6], null]);
    });

    it("checks everything again in the fold's own batch", async () => {
      const w = await make("guards");
      const ids = await w.edits("One", "Two", "Three", "Four");
      const [a, b, c] = ids as [string, string, string];
      // What landed after the run read its page: an approval, a publish.
      await approval(w, `apr_${w.siteId}`, { snapshotId: a });
      await w.store.publish(await w.site(), b);
      // Not under the setting that was read (changed, or switched off).
      expect(await fold(w, ids, "P1D")).toBe(0);
      // Not with another run's lease.
      const [marks, update] = foldStatements({
        siteId: w.siteId,
        token: "squash_lost",
        after: "P30D",
        now: new Date(w.now),
        target: ids[3] as string,
        members: ids.slice(0, 3),
      });
      expect((await sql().batch([marks, update])).map((r) => r.changes)).toEqual([0, 0]);
      expect(await fold(w, ids)).toBe(1);
      expect(await w.into(...ids)).toEqual([null, null, ids[3], null]);
      // A target is never folded, and nothing folds into a snapshot without its tree.
      expect(await fold(w, [ids[3] as string, (await w.edit("Five")).id])).toBe(0);
      expect(await fold(w, [a, c])).toBe(0);
    });

    it("a publish and a fold of the same snapshot: whichever lands first wins", async () => {
      const w = await make("race");
      const ids = await w.edits("One", "Two");
      const [a, b] = ids as [string, string];
      // The fold lands between the publish's checks and its batch.
      const racing = w.over(
        racingDriver(sql(), async () => {
          expect(await fold(w, ids)).toBe(1);
        }),
      );
      const error = await racing.publish(await w.site(), a).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(SnapshotSquashedError);
      expect(error).toMatchObject({
        code: "snapshot_squashed",
        details: { snapshotId: a, squashedInto: b },
      });
      expect((await w.site()).publishedSnapshotId).toBeUndefined();
      // The publish lands first: the fold leaves its snapshot alone, then and later.
      const [c, d] = (await w.edits("Three", "Four")) as [string, string];
      await w.store.publish(await w.site(), c);
      expect(await fold(w, [c, d])).toBe(0);
      await w.store.publish(await w.site(), d);
      expect(await fold(w, [c, (await w.edit("Five")).id])).toBe(0);
      expect((await w.row(c)).published).toBe(1);
    });

    it("waits for a sweep or an import that holds the site", async () => {
      const w = await make("lease");
      const ids = await w.edits("One", "Two");
      w.now += 31 * DAY;
      await sql().run(
        "INSERT INTO gc_state (site_id, lease_token, lease_until) VALUES (?, 'import:x', ?)",
        [w.siteId, new Date(w.now + MINUTE).toISOString()],
      );
      expect(await w.squash()).toMatchObject({ busy: true, folded: 0 });
      expect(await w.into(...ids)).toEqual([null, null]);
      w.now += 2 * MINUTE;
      expect(await w.squash()).toMatchObject({ folded: 1 });
    });

    it("goes on where a run stopped: a spent budget, a crash between two folds", async () => {
      const w = await make("resume");
      const groups: string[][] = [];
      for (let g = 0; g < 4; g++) {
        groups.push(await w.edits(`${g} a`, `${g} b`, `${g} c`));
        w.now += 20 * MINUTE;
      }
      w.now += 31 * DAY;
      // It dies at its second fold.
      let folds = 0;
      const dying = racingDriver(
        sql(),
        async () => {
          throw new Error("the process died");
        },
        (q) => q.startsWith("UPDATE snapshots SET tree = NULL") && ++folds === 2,
      );
      await expect(
        runSquash({ sql: dying, siteId: w.siteId, now: new Date(w.now) }),
      ).rejects.toThrow("the process died");
      expect(await w.into(...(groups[0] as string[]))).toEqual([
        groups[0]?.[2],
        groups[0]?.[2],
        null,
      ]);
      // Runs too small for more than one fold, and pages smaller than two groups, finish the pass.
      const small = { budget: { ...GC_BUDGETS.free, statements: 10 }, page: 5 };
      let runs = 0;
      for (let more = true; more; runs++) more = (await w.squash(small)).more;
      expect(runs).toBeGreaterThan(2);
      const last = new Set(groups.map((g) => g[2]));
      for (const id of groups.flat()) {
        const [into] = await w.into(id);
        // A page's end may split a session; what is folded is in a snapshot of its own session.
        if (into !== null) expect(groups.find((g) => g.includes(id))).toContain(into);
        if (last.has(id)) expect(into).toBeNull();
      }
      const folded = (await w.into(...groups.flat())).filter((x) => x !== null).length;
      expect(folded).toBeGreaterThanOrEqual(5);
    });

    it("groups by the agent run its audit rows name, across pauses", async () => {
      const w = await make("runs");
      const ids: string[] = [];
      for (const [i, run] of ["run_a", "run_b", "run_a", "run_b"].entries()) {
        const id = (await w.edit(`Run ${i}`)).id;
        ids.push(id);
        await sql().run(
          "INSERT INTO audit (at, actor_kind, actor_id, site_id, tool, decision, outcome, snapshot_id, run_id) VALUES (?, 'agent', 'agent_x', ?, 'update_page', 'allow', 'ok', ?, ?)",
          [new Date(w.now).toISOString(), w.siteId, id, run],
        );
        w.now += 30 * MINUTE;
      }
      w.now += 31 * DAY;
      await w.squash();
      expect(await w.into(...ids)).toEqual([ids[2], ids[3], null, null]);
    });

    it("the sweep then takes the dropped trees' buckets and nothing a reader still opens", async () => {
      const w = await make("sweep");
      const ids = await w.edits("One", "Two", "Three");
      const kept = ids.at(-1) as string;
      const refs = await w.store.snapshotRefs.refs(kept);
      const buckets = async () =>
        (
          await sql().get<{ n: number }>(
            "SELECT count(*) AS n FROM snapshot_buckets WHERE site_id = ?",
            [w.siteId],
          )
        )?.n ?? 0;
      await w.sweep(); // verified: every bucket is below the watermark from here on
      const before = await buckets();
      w.now += 31 * DAY;
      expect((await w.squash()).folded).toBe(2);
      await w.sweep();
      expect(await buckets()).toBeLessThan(before);
      expect(await w.store.snapshotRefs.refs(kept)).toEqual(refs);
      for (const ref of refs ?? []) await w.store.readSnapshotNode(ref, w.siteId);
      // Every version the page's history names is there, the folded snapshots' too.
      const page = await w.page();
      const { entries } = await nodeHistory(sql(), w.siteId, page.id);
      expect(entries.map((e) => e.snapshotId)).toEqual([...ids].reverse());
      for (const e of entries) {
        const at = { siteId: w.siteId, nodeId: page.id, hash: e.hash, rev: page.rev };
        expect(isRevertRefusal(await revertTarget(w.store, at))).toBe(false);
      }
    });

    it("a release's base is a root of its own", async () => {
      // The base is the version that was live when the item was pinned. Its snapshot was published
      // and so keeps its tree, and `node_history` names it: here both are gone, as after an older
      // build moved the pointer without the mark, on a node older than the history table.
      const w = await make("base");
      const ids = await w.edits("Base", "Next");
      const page = await w.page();
      const base = await w.store.snapshotRefs.ref(ids[0] as string, page.id);
      const next = await w.store.snapshotRefs.ref(ids[1] as string, page.id);
      await sql().run(
        "INSERT INTO release_items (release_id, site_id, node_id, op, node_kind, base_rev, base_hash, deps, held) VALUES (?, ?, ?, 'remove', 'page', ?, ?, '[]', 0)",
        [`rel_${w.siteId}`, w.siteId, page.id, base?.rev ?? 0, base?.hash ?? ""],
      );
      await sql().run("DELETE FROM node_history WHERE site_id = ? AND node_id = ?", [
        w.siteId,
        page.id,
      ]);
      w.now += 31 * DAY;
      expect((await w.squash()).folded).toBe(1);
      const has = async (hash: string | undefined) =>
        (await headNodeBody(ctx.blobs(), w.siteId, hash ?? "")) !== null;
      await w.sweep();
      await w.sweep();
      expect(await has(next?.hash)).toBe(true);
      expect(await has(base?.hash)).toBe(true);
      await sql().run("DELETE FROM release_items WHERE site_id = ?", [w.siteId]);
      await w.sweep();
      expect(await has(base?.hash)).toBe(false);
    });

    it("picks the site whose last pass is oldest, once a day", async () => {
      const w = await make("due");
      const run = () => runSquash({ sql: sql(), now: new Date(w.now), budget: GC_BUDGETS.paid });
      const seen: (string | undefined)[] = [];
      for (let i = 0; i < 40; i++) {
        const r = await run();
        if (!r.siteId) break;
        seen.push(r.siteId);
      }
      expect(seen.filter((s) => s === w.siteId)).toHaveLength(1);
      expect((await run()).siteId).toBeUndefined();
      w.now += DAY + MINUTE;
      expect((await run()).siteId).toBeDefined();
    });

    it("its actor and label rules hold for what the tools write", async () => {
      const w = await make("labels");
      const room = { kind: "system", id: "sys_liveroom", name: "Live room" } as const;
      const a = await w.snapshot({ actor: room, label: "Live room: agents' session ended" });
      w.now += MINUTE;
      const b = await w.snapshot({ actor: room, label: "Live room: agents' session ended" });
      w.now += MINUTE;
      const c = await w.snapshot({
        actor: { kind: "agent", id: robot.id },
        label: `set_menu by ${robot.id}`,
        metadata: { "cloudhal.tool": "set_menu", "cloudhal.menu": "main" },
      });
      w.now += MINUTE;
      const d = await w.snapshot();
      w.now += 31 * DAY;
      await w.squash();
      expect(await w.into(a.id, b.id, c.id, d.id)).toEqual([b.id, null, d.id, null]);
    });
  });
}
