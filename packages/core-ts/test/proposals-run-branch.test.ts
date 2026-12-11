/** RFC-0058 B4b: a live room files writes as proposals, or as one run branch per run per body. */
import type { ContentEntry } from "@cloudhal/core-contracts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import { currentBlocks, SiteGraphStore, seedStarterSite } from "../src/index.ts";
import { repeatedTargets } from "../src/proposal-branch.ts";

const agent = { kind: "agent" as const, id: "agent_branch0001", name: "Writer" };
const person = { kind: "human" as const, id: "user_branch00001", name: "Editor" };
const RUN = "run_01J0GH78JK";

async function setup() {
  const sql = await BetterSqlite3Driver.open(":memory:");
  const store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
  await store.init();
  const site = await seedStarterSite(store, { name: "Branches", slug: "branches" });
  const entry = await store.createContentEntry(
    {
      siteId: site.id,
      collection: "posts",
      slug: "branched",
      locale: "en",
      status: "draft",
      title: "Branched",
      body: { format: "markdown", value: "# Title\n\nFirst.\n\nSecond.\n" },
      fields: {},
      tags: [],
      author: person,
    },
    { writer: { actor: person, via: "studio" } },
  );
  const blocks = await currentBlocks(entry.body.value, entry.body.blocks);
  return { sql, store, site, entry, ids: blocks.map((b) => b.id) };
}

describe("run branches", () => {
  it("appends a run's operations to its one open branch on the body", async () => {
    const { sql, store, site, entry, ids } = await setup();
    const base = { siteId: site.id, nodeId: entry.id, actor: agent, runId: RUN };
    const first = await store.proposals.land({
      ...base,
      landing: "run_branch",
      ops: [{ op: "replace", block: ids[1] as string, markdown: "First, again." }],
    });
    expect(first).toMatchObject({ runId: RUN, landing: "run_branch", status: "open" });
    const second = await store.proposals.land({
      ...base,
      landing: "run_branch",
      ops: [
        { op: "replace", block: ids[2] as string, markdown: "Second, again." },
        { op: "replace", block: ids[1] as string, markdown: "First, at last." },
      ],
    });
    expect(second.id).toBe(first.id);
    expect(second.ops).toHaveLength(3);
    // Another run, or a plain proposal, files its own.
    const other = await store.proposals.land({
      ...base,
      runId: "run_01J0GH78JM",
      landing: "run_branch",
      ops: first.ops,
    });
    expect(other.id).not.toBe(first.id);
    const own = await store.proposals.land({ ...base, landing: "proposal", ops: first.ops });
    expect(own).toMatchObject({ runId: RUN, landing: "proposal" });
    expect(own.id).not.toBe(first.id);
    expect(await store.proposals.list(site.id, { nodeId: entry.id })).toHaveLength(3);

    // Accepting applies every operation in order; the repeated block's later hash is not pinned.
    const accepted = await store.proposals.accept(first.id, person);
    expect(accepted.status).toBe("accepted");
    const saved = (await store.getContentEntry(entry.id)) as ContentEntry;
    expect(saved.body.value).toBe("# Title\n\nFirst, at last.\n\nSecond, again.\n");
    // Once accepted the branch is closed: the run's next write opens a new one.
    const next = await store.proposals.land({
      ...base,
      landing: "run_branch",
      ops: [{ op: "insert", after: null, markdown: "Lead." }],
    });
    expect(next.id).not.toBe(first.id);
    const row = await sql.get<{ run_id: string; landing: string }>(
      "SELECT run_id, landing FROM body_proposals WHERE id = ?",
      [next.id],
    );
    expect(row).toEqual({ run_id: RUN, landing: "run_branch" });
    await sql.close();
  });

  it("checks a chosen operation's block unless an earlier chosen one names it (#717)", async () => {
    const { sql, store, site, entry, ids } = await setup();
    const block = ids[1] as string;
    const twice = {
      siteId: site.id,
      nodeId: entry.id,
      actor: agent,
      runId: RUN,
      landing: "run_branch" as const,
      ops: [
        { op: "replace" as const, block, markdown: "First, again." },
        { op: "replace" as const, block, markdown: "First, at last." },
      ],
    };
    const branch = await store.proposals.land(twice);
    await store.updateContentEntry(
      { ...entry, body: { ...entry.body, value: "# Title\n\nFirst, by a person.\n\nSecond.\n" } },
      { writer: { actor: person, via: "studio" } },
    );
    // Only the second operation chosen: the first never applies, so the second's block is checked.
    expect((await store.proposals.preview(branch, [1])).problem).toContain("changed");
    await expect(store.proposals.accept(branch.id, person, [1])).rejects.toMatchObject({
      code: "stale",
    });
    expect((await store.proposals.get(branch.id))?.status).toBe("stale");
    const kept = (await store.getContentEntry(entry.id)) as ContentEntry;
    expect(kept.body.value).toBe("# Title\n\nFirst, by a person.\n\nSecond.\n");
    await sql.close();
  });

  it("accepts both operations on one block, or only the later one, while nobody changed it", async () => {
    const { sql, store, site, entry, ids } = await setup();
    const block = ids[1] as string;
    const twice = {
      siteId: site.id,
      nodeId: entry.id,
      actor: agent,
      landing: "run_branch" as const,
      ops: [
        { op: "replace" as const, block, markdown: "First, again." },
        { op: "replace" as const, block, markdown: "First, at last." },
      ],
    };
    const both = await store.proposals.land({ ...twice, runId: RUN });
    expect(await store.proposals.accept(both.id, person, [0, 1])).toMatchObject({
      status: "accepted",
    });
    const saved = (await store.getContentEntry(entry.id)) as ContentEntry;
    expect(saved.body.value).toBe("# Title\n\nFirst, at last.\n\nSecond.\n");

    const later = await store.proposals.land({ ...twice, runId: "run_01J0GH78JM" });
    expect(await store.proposals.accept(later.id, person, [1])).toMatchObject({
      status: "partial",
      acceptedOps: [1],
    });
    const again = (await store.getContentEntry(entry.id)) as ContentEntry;
    expect(again.body.value).toBe("# Title\n\nFirst, at last.\n\nSecond.\n");
    await sql.close();
  });

  it("names the operations whose block an earlier one already named", () => {
    expect([
      ...repeatedTargets([
        { op: "replace", block: "blk_a", markdown: "a" },
        { op: "insert", after: "blk_a", markdown: "b" },
        { op: "delete", block: "blk_b" },
        { op: "replace", block: "blk_a", markdown: "c" },
      ]),
    ]).toEqual([3]);
  });
});
