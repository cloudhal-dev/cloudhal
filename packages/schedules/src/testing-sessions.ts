/**
 * Conformance for RFC-0058 §6b.1's session runs (`SqlSessionRuns`, migration `0038_session_runs`),
 * run against better-sqlite3 and Miniflare D1: opening with the derived id, nesting under an open
 * run of the same site only, the plain-text label, the per-credential cap, closing by the opener
 * only, the 30-minute idle close (read lazily, written by `closeIdle`), the throttled keep-alive,
 * Stop's run tree (`tree`, `stop`: RFC-0058 §6, phase B3) and a review's child runs
 * (`descendants`, bounded: phase E7), the runs a review covers (`roots`, E10), and those reads'
 * query plans: one index search per level, never a scan of `schedule_runs` (#744).
 * Every run read back is checked against the contract.
 */
import { isValid } from "@cloudhal/core-contracts";
import type { SqlDriver, SqlValue } from "@cloudhal/storage";
import { describe, expect, it } from "vitest";
import { runId } from "./ids.ts";
import { DESCENDANTS_SQL, rootsSql, TREE_SQL } from "./sql/run-tree-sql.ts";
import {
  RUN_REVIEW_BOUNDS,
  SESSION_IDLE_MS,
  SESSION_KEEPALIVE_MS,
  SESSION_RUNS_PER_CREDENTIAL,
  SqlSessionRuns,
} from "./sql/session-runs.ts";
import { SqlScheduleStore } from "./sql/store.ts";
import type { ScheduleStoreFactory } from "./testing.ts";

const SITE = "site_sessions01";
const OTHER_SITE = "site_sessions02";
const KEY = "agent_orchestr01";
const SUB = "agent_subagent01";
const T0 = Date.parse("2026-12-07T10:00:00.000Z");

/** The lines of SQLite's `EXPLAIN QUERY PLAN` for `sql` that read `schedule_runs` (`c`, `r`). */
async function runReads(
  sql: SqlDriver,
  query: string,
  params: readonly SqlValue[],
): Promise<string[]> {
  const rows = await sql.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${query}`, params);
  return rows.map((r) => r.detail).filter((d) => /^(SCAN|SEARCH) (schedule_runs|c|r)\b/.test(d));
}

/** A read of `schedule_runs` by its primary key, or by `schedule_runs_parent` on both columns. */
const INDEXED_READ =
  /^SEARCH (schedule_runs|c|r) USING INDEX (sqlite_autoindex_schedule_runs_1 \(id=\?\)|schedule_runs_parent \(site_id=\? AND parent_run_id=\?\))$/;
const CHILD_SEARCH = "SEARCH c USING INDEX schedule_runs_parent (site_id=? AND parent_run_id=?)";

export function describeSessionRunConformance(label: string, factory: ScheduleStoreFactory): void {
  describe(`session runs: ${label}`, () => {
    async function setup() {
      const sql: SqlDriver = await factory.create();
      let now = T0;
      const clock = {
        now: () => new Date(now),
        advance: (ms: number) => {
          now += ms;
        },
      };
      return { sql, clock, runs: new SqlSessionRuns(sql, { now: clock.now }) };
    }

    it("opens a run with the derived id, readable as a session run of the contract", async () => {
      const { sql, runs } = await setup();
      const opened = await runs.open({ siteId: SITE, credential: KEY, label: "Launch post" });
      if (!opened.ok) throw new Error(opened.code);
      const at = new Date(T0).toISOString();
      expect(opened.run.id).toBe(await runId(KEY, at));
      expect(opened.run).toMatchObject({
        subject: { kind: "session", label: "Launch post" },
        occurrenceAt: at,
        state: "running",
        attempt: 1,
      });
      const read = await runs.get(opened.run.id);
      expect(read?.open).toBe(true);
      expect(read?.credential).toBe(KEY);
      expect(read?.idleAt).toBe(new Date(T0 + SESSION_IDLE_MS).toISOString());
      expect(isValid("schedule-run", read?.run)).toBe(true);
      // The schedule store lists it with its subject.
      const listed = await new SqlScheduleStore(sql).getRun(SITE, opened.run.id);
      expect(listed?.subject).toEqual({ kind: "session", label: "Launch post" });
      // Two opens in one millisecond get two runs.
      const second = await runs.open({ siteId: SITE, credential: KEY });
      expect(second.ok && second.run.id).not.toBe(opened.run.id);
    });

    it("nests under an open run of the same site only", async () => {
      const { clock, runs } = await setup();
      const root = await runs.open({ siteId: SITE, credential: KEY });
      if (!root.ok) throw new Error(root.code);
      const child = await runs.open({ siteId: SITE, credential: SUB, parentRunId: root.run.id });
      expect(child.ok && child.run.subject).toEqual({ kind: "session", parentRunId: root.run.id });
      expect(
        await runs.open({ siteId: OTHER_SITE, credential: SUB, parentRunId: root.run.id }),
      ).toEqual({ ok: false, code: "parent_not_open" });
      expect(
        await runs.open({ siteId: SITE, credential: SUB, parentRunId: "run_unknown0001" }),
      ).toEqual({ ok: false, code: "parent_not_open" });
      expect(await runs.close(root.run.id, KEY)).toBe("closed");
      clock.advance(1);
      expect(await runs.open({ siteId: SITE, credential: SUB, parentRunId: root.run.id })).toEqual({
        ok: false,
        code: "parent_not_open",
      });
    });

    it("refuses a label that is not plain text of at most 200 characters", async () => {
      const { runs } = await setup();
      for (const bad of ["a\u0007b", "line\nbreak", "‮evil", "x".repeat(201)])
        expect(await runs.open({ siteId: SITE, credential: KEY, label: bad })).toEqual({
          ok: false,
          code: "invalid_label",
        });
      expect((await runs.open({ siteId: SITE, credential: KEY, label: "x".repeat(200) })).ok).toBe(
        true,
      );
    });

    it("caps the open runs of one credential on one site", async () => {
      const { clock, runs } = await setup();
      for (let i = 0; i < SESSION_RUNS_PER_CREDENTIAL; i++) {
        expect((await runs.open({ siteId: SITE, credential: KEY })).ok).toBe(true);
        clock.advance(1);
      }
      expect(await runs.open({ siteId: SITE, credential: KEY })).toEqual({
        ok: false,
        code: "too_many_runs",
      });
      expect((await runs.open({ siteId: SITE, credential: SUB })).ok).toBe(true);
      expect((await runs.open({ siteId: OTHER_SITE, credential: KEY })).ok).toBe(true);
    }, 30_000);

    it("closes for its opener only", async () => {
      const { runs } = await setup();
      const opened = await runs.open({ siteId: SITE, credential: KEY });
      if (!opened.ok) throw new Error(opened.code);
      expect(await runs.close(opened.run.id, SUB)).toBe("not_found");
      expect(await runs.close("run_unknown0001", KEY)).toBe("not_found");
      expect(await runs.close(opened.run.id, KEY)).toBe("closed");
      expect(await runs.close(opened.run.id, KEY)).toBe("already");
      const read = await runs.get(opened.run.id);
      expect(read?.open).toBe(false);
      expect(read?.run).toMatchObject({ state: "succeeded", endedAt: new Date(T0).toISOString() });
      expect(isValid("schedule-run", read?.run)).toBe(true);
    });

    it("closes itself after 30 idle minutes; calls keep it open, writing at most every 5 minutes", async () => {
      const { clock, runs } = await setup();
      const opened = await runs.open({ siteId: SITE, credential: KEY });
      if (!opened.ok) throw new Error(opened.code);
      const id = opened.run.id;
      clock.advance(SESSION_KEEPALIVE_MS - 1);
      let read = await runs.get(id);
      expect(read && (await runs.keepAlive(read))).toBe(false);
      clock.advance(2);
      read = await runs.get(id);
      expect(read && (await runs.keepAlive(read))).toBe(true);
      const idleAt = T0 + SESSION_KEEPALIVE_MS + 1 + SESSION_IDLE_MS;
      expect((await runs.get(id))?.idleAt).toBe(new Date(idleAt).toISOString());
      clock.advance(SESSION_IDLE_MS);
      read = await runs.get(id);
      expect(read?.open).toBe(false);
      expect(read && (await runs.keepAlive(read))).toBe(false);
      expect(await runs.closeIdle(SITE)).toBe(1);
      read = await runs.get(id);
      expect(read?.run).toMatchObject({
        state: "succeeded",
        endedAt: new Date(idleAt).toISOString(),
      });
      expect(await runs.closeIdle(SITE)).toBe(0);
    });

    it("reads a run's tree and stops its session runs, once", async () => {
      const { runs } = await setup();
      const root = await runs.open({ siteId: SITE, credential: KEY, label: "Launch" });
      if (!root.ok) throw new Error(root.code);
      const child = await runs.open({ siteId: SITE, credential: SUB, parentRunId: root.run.id });
      if (!child.ok) throw new Error(child.code);
      const grand = await runs.open({ siteId: SITE, credential: SUB, parentRunId: child.run.id });
      if (!grand.ok) throw new Error(grand.code);
      const other = await runs.open({ siteId: SITE, credential: KEY });
      if (!other.ok) throw new Error(other.code);
      const tree = await runs.tree(SITE, root.run.id);
      expect(tree.map((n) => n.id)).toEqual([root.run.id, child.run.id, grand.run.id]);
      expect(tree[1]).toMatchObject({ kind: "session", subjectId: SUB, parentRunId: root.run.id });
      expect(await runs.tree(OTHER_SITE, root.run.id)).toEqual([]);
      const ids = tree.map((n) => n.id);
      expect(await runs.stop(SITE, ids)).toBe(3);
      expect(await runs.stop(SITE, ids)).toBe(0);
      const read = await runs.get(grand.run.id);
      expect(read?.open).toBe(false);
      expect(read?.run).toMatchObject({ state: "killed", error: { code: "run_stopped" } });
      expect(isValid("schedule-run", read?.run)).toBe(true);
      expect((await runs.get(other.run.id))?.open).toBe(true);
      // Nothing opens under a stopped run.
      expect(await runs.open({ siteId: SITE, credential: SUB, parentRunId: child.run.id })).toEqual(
        {
          ok: false,
          code: "parent_not_open",
        },
      );
    });

    it("reads a run's child runs for a review, bounded in depth and count", async () => {
      const { runs, clock } = await setup();
      const open = async (credential: string, parentRunId?: string) => {
        clock.advance(1);
        const r = await runs.open({ siteId: SITE, credential, parentRunId });
        if (!r.ok) throw new Error(r.code);
        return r.run.id;
      };
      const root = await open(KEY);
      const a = await open(SUB, root);
      const b = await open(KEY, root);
      const a1 = await open(SUB, a);
      const a2 = await open(SUB, a1);
      const other = await open(KEY);
      const all = await runs.descendants(SITE, root);
      expect(all.ids[0]).toBe(root);
      expect([...all.ids].sort()).toEqual([root, a, b, a1, a2].sort());
      expect(all.truncated).toBe(false);
      expect(all.ids).not.toContain(other);
      expect(RUN_REVIEW_BOUNDS).toEqual({ depth: 4, max: 200 });
      // A child run is reviewed with its own children; a leaf alone.
      expect([...(await runs.descendants(SITE, a)).ids].sort()).toEqual([a, a1, a2].sort());
      expect(await runs.descendants(SITE, a2)).toEqual({ ids: [a2], truncated: false });
      // Past the depth: the deeper runs are left out, and it says so.
      const shallow = await runs.descendants(SITE, root, { depth: 1, max: 200 });
      expect([...shallow.ids].sort()).toEqual([root, a, b].sort());
      expect(shallow.truncated).toBe(true);
      // Past the count: the first runs breadth first, and it says so.
      const few = await runs.descendants(SITE, root, { depth: 4, max: 3 });
      expect(few.ids).toHaveLength(3);
      expect(few.ids[0]).toBe(root);
      expect([...few.ids.slice(1)].sort()).toEqual([a, b].sort());
      expect(few.truncated).toBe(true);
      expect((await runs.descendants(SITE, root, { depth: 4, max: 5 })).truncated).toBe(false);
      // Another site's run, or no run at all: nothing.
      expect(await runs.descendants(OTHER_SITE, root)).toEqual({ ids: [], truncated: false });
      expect(await runs.descendants(SITE, "run_unknown0001")).toEqual({
        ids: [],
        truncated: false,
      });
    });

    it("finds the run whose review covers each run, bounded in depth (E10)", async () => {
      const { runs, clock } = await setup();
      const open = async (credential: string, parentRunId?: string, label?: string) => {
        clock.advance(1);
        const r = await runs.open({ siteId: SITE, credential, parentRunId, label });
        if (!r.ok) throw new Error(r.code);
        return r.run.id;
      };
      const root = await open(KEY, undefined, "Launch");
      const a = await open(SUB, root);
      const a1 = await open(SUB, a);
      const a2 = await open(SUB, a1);
      const other = await open(KEY);
      expect(await runs.close(other, KEY)).toBe("closed");
      const found = await runs.roots(SITE, [a2, a, root, other, "run_unknown0001"]);
      expect(found.get(a2)).toEqual({
        id: root,
        kind: "session",
        label: "Launch",
        state: "running",
        startedAt: new Date(T0 + 1).toISOString(),
      });
      expect(found.get(a)?.id).toBe(root);
      expect(found.get(root)?.id).toBe(root);
      expect(found.get(other)).toMatchObject({ id: other, state: "succeeded" });
      expect(found.get(other)?.endedAt).toBeDefined();
      expect(found.has("run_unknown0001")).toBe(false);
      // At most `depth` levels up: a deeper run is covered by the ancestor that far up.
      expect((await runs.roots(SITE, [a2], 1)).get(a2)?.id).toBe(a1);
      expect((await runs.roots(SITE, [a2], 0)).get(a2)?.id).toBe(a2);
      // More ids than one read binds, and another site's runs: nothing of theirs.
      const many = [...Array.from({ length: 60 }, (_, i) => `run_fill${i}`), a2];
      expect((await runs.roots(SITE, many)).get(a2)?.id).toBe(root);
      expect((await runs.roots(OTHER_SITE, [a2, root])).size).toBe(0);
    });

    it("reads child runs by schedule_runs_parent, never scanning the site's runs (#744)", async () => {
      const { sql, runs, clock } = await setup();
      let parent: string | undefined;
      for (let i = 0; i < 6; i += 1) {
        clock.advance(1);
        const r = await runs.open({ siteId: SITE, credential: SUB, parentRunId: parent });
        if (!r.ok) throw new Error(r.code);
        parent = r.run.id;
      }
      const index = await sql.get<{ sql: string }>(
        "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'schedule_runs_parent'",
      );
      expect(index?.sql).toContain("WHERE parent_run_id IS NOT NULL");
      // Without statistics (a fresh database), then with them: SQLite may reorder the joins.
      for (const pass of ["fresh", "analyzed"]) {
        if (pass === "analyzed") await sql.exec("ANALYZE");
        const tree = await runReads(sql, TREE_SQL, ["run_x", SITE, SITE, 500]);
        const down = await runReads(sql, DESCENDANTS_SQL, ["run_x", SITE, SITE, 5, 201]);
        const up = await runReads(sql, rootsSql(2), [SITE, "run_x", "run_y", SITE, 4, SITE]);
        expect(tree, pass).toContain(CHILD_SEARCH);
        expect(down, pass).toContain(CHILD_SEARCH);
        for (const line of [...tree, ...down, ...up]) expect(line, pass).toMatch(INDEXED_READ);
      }
    });
  });
}
