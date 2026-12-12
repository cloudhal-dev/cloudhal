/**
 * RFC-0058 phase E7: a run's body proposals, its child runs' included (`BodyProposals.list` with
 * `runId`, on the `body_proposals_run` index), and a body proposal read per block
 * (`proposalBlocks`); every run's open proposals on a site (`openRunRows`, phase E10). Called by `describeSiteGraphStore`, so it runs on better-sqlite3 and
 * Miniflare D1.
 */
import type { Actor, ContentEntry, Site } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { currentBlocks } from "./body-index.ts";
import { groupOps, proposalBlocks } from "./proposal-blocks.ts";
import { openOfRunsSql, openRunRows, openRunRowsSql } from "./proposal-runs.ts";
import { seedStarterSite } from "./seed.ts";
import type { SuiteContext } from "./testing-taxonomy.ts";

const person: Actor = { kind: "human", id: "user_01HZX8K3Q9CD", name: "Halil" };
const robot: Actor = { kind: "agent", id: "agent_01HZX8K3Q9YZ", name: "Newsroom Agent" };
const RUN = "run_01J0E7ROOT01";
const CHILD = "run_01J0E7CHILD1";
const OTHER = "run_01J0E7OTHER1";

/** The query plan's details of `sql` (SQLite's `EXPLAIN QUERY PLAN`). */
async function plan(ctx: SuiteContext, sql: string, params: (string | number)[]): Promise<string> {
  const rows = await ctx.sql().all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, params);
  return rows.map((r) => r.detail).join("\n");
}

export function proposalRunsSuite(ctx: SuiteContext): void {
  describe("RFC-0058 E7 run branches", { timeout: 90_000 }, () => {
    async function setup(
      body = "# Title\n\nFirst.\n\nSecond.\n\nThird.\n",
    ): Promise<{ site: Site; entry: ContentEntry; ids: string[] }> {
      const store = ctx.store();
      const site = await seedStarterSite(store, { name: "Runs", slug: "runs" });
      const entry = await store.createContentEntry(
        {
          siteId: site.id,
          collection: "posts",
          slug: "branched",
          locale: "en",
          status: "draft",
          title: "Branched",
          body: { format: "markdown", value: body },
          fields: {},
          tags: [],
          author: person,
        },
        { writer: { actor: person, via: "studio" } },
      );
      const blocks = await currentBlocks(entry.body.value, entry.body.blocks);
      return { site, entry, ids: blocks.map((b) => b.id) };
    }

    it("lists a run's open body proposals, its child runs' included", async () => {
      const store = ctx.store();
      const { site, entry, ids } = await setup();
      const on = { siteId: site.id, nodeId: entry.id, actor: robot };
      const replace = (i: number, markdown: string) => [
        { op: "replace" as const, block: ids[i] as string, markdown },
      ];
      const branch = await store.proposals.land({
        ...on,
        runId: RUN,
        landing: "run_branch",
        ops: replace(1, "First, again."),
      });
      const child = await store.proposals.land({
        ...on,
        runId: CHILD,
        landing: "proposal",
        ops: replace(2, "Second, again."),
      });
      const other = await store.proposals.land({
        ...on,
        runId: OTHER,
        landing: "run_branch",
        ops: replace(3, "Third, again."),
      });
      await store.proposals.create({ ...on, ops: replace(1, "First, by hand.") });

      const ids0 = (list: { id: string }[]) => list.map((p) => p.id);
      expect(ids0(await store.proposals.list(site.id, { runId: RUN }))).toEqual([branch.id]);
      // Newest first, across the runs named.
      expect(ids0(await store.proposals.list(site.id, { runId: [RUN, CHILD] }))).toEqual([
        child.id,
        branch.id,
      ]);
      expect(
        ids0(await store.proposals.list(site.id, { runId: [RUN, CHILD], nodeId: entry.id })),
      ).toEqual([child.id, branch.id]);
      expect(
        await store.proposals.list(site.id, { runId: RUN, nodeId: "ent_elsewhere01" }),
      ).toEqual([]);
      expect(await store.proposals.list(site.id, { runId: RUN, limit: 1 })).toHaveLength(1);
      // More runs than one read binds: the later reads find theirs too.
      const many = [RUN, ...Array.from({ length: 58 }, (_, i) => `run_01J0E7FILL${i}`), CHILD];
      expect(ids0(await store.proposals.list(site.id, { runId: many }))).toEqual([
        child.id,
        branch.id,
      ]);
      // Open ones only: another status, no run or too many runs are refused.
      for (const query of [
        { runId: RUN, status: "all" as const },
        { runId: RUN, status: "accepted" as const },
        { runId: [] },
        { runId: Array.from({ length: 201 }, (_, i) => `run_01J0E7MANY${i}`) },
      ])
        await expect(store.proposals.list(site.id, query)).rejects.toMatchObject({
          code: "invalid",
        });
      // A decided branch leaves the run's list; the other run's stays its own.
      await store.proposals.reject(branch.id, person);
      expect(ids0(await store.proposals.list(site.id, { runId: [RUN, CHILD] }))).toEqual([
        child.id,
      ]);
      expect(ids0(await store.proposals.list(site.id, { runId: OTHER }))).toEqual([other.id]);
    });

    it("reads a run's open proposals on the partial run index", async () => {
      for (const table of ["body_proposals", "page_proposals"] as const) {
        const [one, two] = [
          await plan(ctx, openOfRunsSql(table, 1, false), ["site_x", RUN, 50]),
          await plan(ctx, openOfRunsSql(table, 2, true), ["site_x", RUN, CHILD, "ent_x", 50]),
        ];
        const index = table === "body_proposals" ? "body_proposals_run" : "page_proposals_run";
        expect(one).toContain(index);
        expect(two).toContain(index);
      }
    });

    it("reads every run's open proposals on a site, bounded, on the run indexes (E10)", async () => {
      const store = ctx.store();
      const { site, entry, ids } = await setup();
      const on = { siteId: site.id, nodeId: entry.id, actor: robot };
      const replace = (i: number, markdown: string) => [
        { op: "replace" as const, block: ids[i] as string, markdown },
      ];
      const branch = await store.proposals.land({
        ...on,
        runId: RUN,
        landing: "run_branch",
        ops: replace(1, "First, again."),
      });
      const child = await store.proposals.land({
        ...on,
        runId: CHILD,
        landing: "proposal",
        ops: replace(2, "Second, again."),
      });
      const decided = await store.proposals.land({
        ...on,
        runId: OTHER,
        landing: "run_branch",
        ops: replace(3, "Third, again."),
      });
      await store.proposals.reject(decided.id, person);
      // Filed with `edit_body {mode: "propose"}`: no run, not listed.
      await store.proposals.create({ ...on, ops: replace(1, "First, by hand.") });

      const read = await openRunRows(ctx.sql(), site.id);
      expect(read.truncated).toBe(false);
      expect(read.rows.map((r) => r.runId).sort()).toEqual([CHILD, RUN].sort());
      expect(read.rows.find((r) => r.runId === RUN)).toEqual({
        runId: RUN,
        nodeId: entry.id,
        createdAt: branch.createdAt,
        actor: robot,
        kind: "body",
      });
      expect(read.rows.find((r) => r.runId === CHILD)?.createdAt).toBe(child.createdAt);
      // Past the bound: that many rows, and it says so.
      const one = await openRunRows(ctx.sql(), site.id, 1);
      expect(one.rows).toHaveLength(1);
      expect(one.truncated).toBe(true);
      expect(await openRunRows(ctx.sql(), "site_elsewhere01")).toEqual({
        rows: [],
        truncated: false,
      });
      for (const table of ["body_proposals", "page_proposals"] as const)
        expect(await plan(ctx, openRunRowsSql(table), ["site_x", 10])).toContain(`${table}_run`);
    });

    it("reads a body proposal per block: now, after, or why it no longer applies", async () => {
      const store = ctx.store();
      const { site, entry, ids } = await setup();
      const [, b1, b2, b3] = ids as [string, string, string, string];
      const branch = await store.proposals.land({
        siteId: site.id,
        nodeId: entry.id,
        actor: robot,
        runId: RUN,
        landing: "run_branch",
        ops: [
          { op: "replace", block: b1, markdown: "First, again." },
          { op: "insert", after: b2, markdown: "Inserted." },
          { op: "delete", block: b3 },
          { op: "replace", block: b1, markdown: "First, at last." },
          { op: "move", block: b2, after: null },
        ],
      });
      expect(groupOps(branch.ops).map((g) => g.ops)).toEqual([[0, 3], [1], [2], [4]]);
      const read = await proposalBlocks(store.proposals, branch);
      expect(read).toEqual({
        total: 4,
        groups: [
          { kind: "block", block: b1, ops: [0, 3], now: "First.", after: "First, at last." },
          { kind: "insert", follows: b2, ops: [1], after: "Inserted." },
          { kind: "block", block: b3, ops: [2], now: "Third.", deleted: true },
          { kind: "block", block: b2, ops: [4], now: "Second.", after: "Second.", follows: null },
        ],
      });
      // A page at a time.
      const first = await proposalBlocks(store.proposals, branch, { limit: 3 });
      expect(first.groups.map((g) => g.ops)).toEqual([[0, 3], [1], [2]]);
      expect(first.nextOffset).toBe(3);
      const rest = await proposalBlocks(store.proposals, branch, { offset: 3, limit: 3 });
      expect(rest.groups.map((g) => g.ops)).toEqual([[4]]);
      expect(rest).not.toHaveProperty("nextOffset");

      // A person rewrites the first paragraph: only its group no longer applies.
      const now = (await store.getContentEntry(entry.id)) as ContentEntry;
      await store.updateContentEntry(
        {
          ...now,
          body: { ...now.body, value: "# Title\n\nFirst, by a person.\n\nSecond.\n\nThird.\n" },
        },
        { writer: { actor: person, via: "studio" } },
      );
      const changed = await proposalBlocks(store.proposals, branch);
      expect(changed.groups[0]).toMatchObject({
        block: b1,
        now: "First, by a person.",
        problem: { reason: "changed" },
      });
      expect(changed.groups[0]).not.toHaveProperty("after");
      expect(changed.groups.slice(1).every((g) => g.problem === undefined)).toBe(true);
      // Accepting only the rows that still apply goes through.
      expect(
        (await store.proposals.preview(branch, [1, 2, 4])).proposed?.startsWith("Second."),
      ).toBe(true);

      // The article is gone: the groups, and why none applies.
      await store.deleteContentEntry((await store.getContentEntry(entry.id)) as ContentEntry);
      const gone = await proposalBlocks(store.proposals, branch);
      expect(gone.total).toBe(4);
      expect(gone.problem).toMatch(/not found/);
      expect(gone.groups.every((g) => g.now === undefined && g.after === undefined)).toBe(true);
    });

    it("says a group's block is gone", async () => {
      const store = ctx.store();
      const { site, entry, ids } = await setup();
      const p = await store.proposals.create({
        siteId: site.id,
        nodeId: entry.id,
        actor: robot,
        ops: [{ op: "replace", block: ids[3] as string, markdown: "Third, again." }],
      });
      const now = (await store.getContentEntry(entry.id)) as ContentEntry;
      await store.updateContentEntry(
        { ...now, body: { ...now.body, value: "# Title\n\nFirst.\n\nSecond.\n" } },
        { writer: { actor: person, via: "studio" } },
      );
      const read = await proposalBlocks(store.proposals, p);
      expect(read.groups).toEqual([
        {
          kind: "block",
          block: ids[3],
          ops: [0],
          problem: { reason: "gone", message: expect.stringContaining("not found") },
        },
      ]);
    });
  });
}
