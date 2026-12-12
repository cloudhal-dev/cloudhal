/**
 * #739: accepting or previewing a run branch takes the whole branch (up to `BRANCH_OPS_MAX`
 * operations), not `MAX_BODY_OPS`; every other path keeps `MAX_BODY_OPS`. Called by
 * `describeSiteGraphStore`, so it runs on better-sqlite3 and Miniflare D1.
 */
import type { Actor, ContentEntry, Site } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { currentBlocks } from "./body-index.ts";
import { applyBodyOps, type BodyOp, MAX_BODY_OPS, parseBodyOps } from "./body-ops.ts";
import { proposalBlocks } from "./proposal-blocks.ts";
import type { BodyProposal } from "./proposals.ts";
import { seedStarterSite } from "./seed.ts";
import type { SiteGraphStore } from "./store.ts";
import type { SuiteContext } from "./testing-taxonomy.ts";

const person: Actor = { kind: "human", id: "user_01HZX8K3Q9CD", name: "Halil" };
const robot: Actor = { kind: "agent", id: "agent_01HZX8K3Q9YZ", name: "Newsroom Agent" };
const RUN = "run_01J0E739ROOT1";
const AGAIN = "run_01J0E739AGAIN";

/** `n` replaces of `block`, the last one winning: "<word>, take 0." … "<word>, take n-1.". */
const takes = (block: string, word: string, n: number): BodyOp[] =>
  Array.from({ length: n }, (_, i) => ({ op: "replace", block, markdown: `${word}, take ${i}.` }));

/** A run's branch of `ops`, filed as an agent writes them: at most 40 operations a write. */
async function branchOf(
  store: SiteGraphStore,
  on: { siteId: string; nodeId: string; runId: string },
  ops: readonly BodyOp[],
): Promise<BodyProposal> {
  let branch: BodyProposal | undefined;
  for (let i = 0; i < ops.length; i += 40) {
    const write = ops.slice(i, i + 40);
    branch = await store.proposals.land({ ...on, actor: robot, landing: "run_branch", ops: write });
  }
  expect(branch?.ops).toHaveLength(ops.length);
  return branch as BodyProposal;
}

export function branchAcceptSuite(ctx: SuiteContext): void {
  describe("#739 a run branch accepts whole", { timeout: 90_000 }, () => {
    async function setup(): Promise<{ site: Site; entry: ContentEntry; ids: string[] }> {
      const store = ctx.store();
      const site = await seedStarterSite(store, { name: "Big", slug: "big" });
      const entry = await store.createContentEntry(
        {
          siteId: site.id,
          collection: "posts",
          slug: "big-branch",
          locale: "en",
          status: "draft",
          title: "Big branch",
          body: { format: "markdown", value: "# Title\n\nFirst.\n\nSecond.\n\nThird.\n" },
          fields: {},
          tags: [],
          author: person,
        },
        { writer: { actor: person, via: "studio" } },
      );
      const blocks = await currentBlocks(entry.body.value, entry.body.blocks);
      return { site, entry, ids: blocks.map((b) => b.id) };
    }

    it("accepts and previews a 120-operation run branch, whole and in part", async () => {
      const store = ctx.store();
      const { site, entry, ids } = await setup();
      const [, b1, b2] = ids as [string, string, string];
      const on = { siteId: site.id, nodeId: entry.id };
      const branch = await branchOf(store, { ...on, runId: RUN }, [
        ...takes(b1, "First", 70),
        ...takes(b2, "Second", 50),
      ]);
      const whole = "# Title\n\nFirst, take 69.\n\nSecond, take 49.\n\nThird.\n";
      expect(await store.proposals.preview(branch)).toMatchObject({ proposed: whole });
      // The per-block view: a group of 70 operations applies, as accepting it would.
      const read = await proposalBlocks(store.proposals, branch);
      expect(read.groups.map((g) => [g.ops.length, g.after, g.problem])).toEqual([
        [70, "First, take 69.", undefined],
        [50, "Second, take 49.", undefined],
      ]);
      expect(await store.proposals.accept(branch.id, person)).toMatchObject({
        status: "accepted",
      });
      expect(((await store.getContentEntry(entry.id)) as ContentEntry).body.value).toBe(whole);

      // A fresh branch, 80 of its 120 operations chosen.
      const fresh = await branchOf(store, { ...on, runId: AGAIN }, [
        ...takes(b1, "First, again", 70),
        ...takes(b2, "Second, again", 50),
      ]);
      const chosen = Array.from({ length: 80 }, (_, i) => i);
      const part = "# Title\n\nFirst, again, take 69.\n\nSecond, again, take 9.\n\nThird.\n";
      expect(await store.proposals.preview(fresh, chosen)).toMatchObject({ proposed: part });
      expect(await store.proposals.accept(fresh.id, person, chosen)).toMatchObject({
        status: "partial",
        acceptedOps: chosen,
      });
      expect(((await store.getContentEntry(entry.id)) as ContentEntry).body.value).toBe(part);
    });

    it(`keeps ${MAX_BODY_OPS} operations a call everywhere else`, async () => {
      const store = ctx.store();
      const { site, entry, ids } = await setup();
      const b1 = ids[1] as string;
      const on = { siteId: site.id, nodeId: entry.id };
      const many = takes(b1, "First", 60);
      // A direct write and an ordinary proposal.
      const blocks = await currentBlocks(entry.body.value, entry.body.blocks);
      expect(() => applyBodyOps(entry.body.value, blocks, many)).toThrow(/at most 50/);
      expect(() => parseBodyOps(many)).toThrow(/at most 50/);
      await expect(store.proposals.create({ ...on, actor: robot, ops: many })).rejects.toThrow(
        /at most 50/,
      );
      // A proposal that is not a run branch, holding more: accepting and previewing refuse it.
      const p = await branchOf(store, { ...on, runId: RUN }, many);
      await ctx.sql().run("UPDATE body_proposals SET landing = 'proposal' WHERE id = ?", [p.id]);
      const plain = (await store.proposals.get(p.id)) as BodyProposal;
      expect(plain.landing).toBe("proposal");
      expect((await store.proposals.preview(plain)).problem).toMatch(/at most 50/);
      await expect(store.proposals.accept(p.id, person)).rejects.toMatchObject({
        code: "invalid",
      });
      const read = await proposalBlocks(store.proposals, plain);
      expect(read.groups[0]?.problem).toMatchObject({ reason: "invalid" });
      expect((await store.proposals.get(p.id))?.status).toBe("open");
      expect(((await store.getContentEntry(entry.id)) as ContentEntry).body.value).toBe(
        entry.body.value,
      );
    });
  });
}
