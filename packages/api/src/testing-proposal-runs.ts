/**
 * RFC-0058 phase E7 over REST: `GET …/proposals?runId=` and `GET …/page-proposals?runId=` list a
 * run's open proposals with its child runs' (resolved through `schedule_runs.parent_run_id`), and
 * `GET …/proposals/:proposalId/blocks` reads a body proposal per block; phase E10's
 * `GET …/proposals/runs` lists the runs to review, child runs grouped under their root. Called by
 * `describeApi`, so it runs on better-sqlite3 and Miniflare D1.
 */
import type { SurfaceSection } from "@cloudhal/core-contracts";
import { currentBlocks, LiveSettingsStore, type SiteGraphStore } from "@cloudhal/core-ts";
import { SqlSessionRuns } from "@cloudhal/schedules/sql";
import { expect, it } from "vitest";

export interface ProposalRunsContext {
  store(): SiteGraphStore;
  siteId(): string;
  call(path: string, init?: RequestInit): Promise<{ status: number; body: unknown }>;
  auth: RequestInit;
}

const robot = { kind: "agent" as const, id: "agent_01HZX8K3RUNS", name: "Writer" };
const person = { kind: "human" as const, id: "user_apitest00001", name: "Tester" };

/** A surface section with one heading (`h0`). */
const surface = (id: string): SurfaceSection =>
  ({
    id,
    kind: "surface",
    catalog: "blog@1",
    components: [
      { id: "root", component: "Stack", children: ["h0"] },
      { id: "h0", component: "Heading", props: { text: "Hello", level: 2 } },
    ],
  }) as SurfaceSection;

interface RunsListed {
  level: string;
  items: { runId: string; newestAt: string }[];
  total: number;
  truncated: boolean;
  nextCursor?: string;
}

interface Listed {
  items: { proposal: { id: string } }[];
  runs?: { ids: string[]; truncated: boolean };
}

export function proposalRunsApiSuite(ctx: ProposalRunsContext): void {
  /** A root run, a child under it and a run of its own, as `open_run` opens them. */
  async function runs(label?: string) {
    const sessions = new SqlSessionRuns(ctx.store().sql);
    const open = async (credential: string, parentRunId?: string) => {
      const r = await sessions.open({
        siteId: ctx.siteId(),
        credential,
        parentRunId,
        ...(parentRunId === undefined && label ? { label } : {}),
      });
      if (!r.ok) throw new Error(r.code);
      return r.run.id;
    };
    const root = await open("agent_01HZX8K3ROOT");
    const child = await open("agent_01HZX8K3CHLD", root);
    const other = await open("agent_01HZX8K3OTHR");
    return { root, child, other };
  }

  it("lists a run's open proposals with its child runs', and reads one per block (E7)", async () => {
    const store = ctx.store();
    const siteId = ctx.siteId();
    const { root, child, other } = await runs();
    const entry = await store.createContentEntry(
      {
        siteId,
        collection: "posts",
        slug: "run-review",
        locale: "en",
        status: "draft",
        title: "Run review",
        body: { format: "markdown", value: "# Title\n\nFirst.\n\nSecond.\n" },
        fields: {},
        tags: [],
        author: person,
      },
      { writer: { actor: person, via: "studio" } },
    );
    const [, b1, b2] = (await currentBlocks(entry.body.value, entry.body.blocks)).map((b) => b.id);
    const on = { siteId, nodeId: entry.id, actor: robot };
    const branch = await store.proposals.land({
      ...on,
      runId: root,
      landing: "run_branch",
      ops: [
        { op: "replace", block: b1 as string, markdown: "First, again." },
        { op: "insert", after: b2 as string, markdown: "Third." },
      ],
    });
    const sub = await store.proposals.land({
      ...on,
      runId: child,
      landing: "proposal",
      ops: [{ op: "replace", block: b2 as string, markdown: "Second, again." }],
    });
    await store.proposals.land({
      ...on,
      runId: other,
      landing: "proposal",
      ops: [{ op: "delete", block: b2 as string }],
    });
    const S = `/api/sites/${siteId}`;
    const listed = await ctx.call(`${S}/proposals?runId=${root}`, ctx.auth);
    expect(listed.status).toBe(200);
    const body = listed.body as Listed;
    // Newest first; the clock may give both the same millisecond, so as a set.
    expect(body.items.map((i) => i.proposal.id).sort()).toEqual([sub.id, branch.id].sort());
    expect([...(body.runs?.ids ?? [])].sort()).toEqual([root, child].sort());
    expect(body.runs?.truncated).toBe(false);
    // A child run's review is its own; a run `schedule_runs` does not know covers itself.
    const own = (await ctx.call(`${S}/proposals?runId=${child}`, ctx.auth)).body as Listed;
    expect(own.items.map((i) => i.proposal.id)).toEqual([sub.id]);
    expect(
      (await ctx.call(`${S}/proposals?runId=run_unknown00001`, ctx.auth)).body as Listed,
    ).toEqual({ items: [], runs: { ids: ["run_unknown00001"], truncated: false } });
    // A bad run id, or a status other than open with one, is refused.
    for (const query of ["runId=nope", "runId=run_x", `runId=${root}&status=all`])
      expect((await ctx.call(`${S}/proposals?${query}`, ctx.auth)).status).toBe(400);

    // Per block: the first paragraph's replacement and the insert, each a row.
    const blocks = await ctx.call(`${S}/proposals/${branch.id}/blocks`, ctx.auth);
    expect(blocks).toEqual({
      status: 200,
      body: {
        total: 2,
        groups: [
          { kind: "block", block: b1, ops: [0], now: "First.", after: "First, again." },
          { kind: "insert", follows: b2, ops: [1], after: "Third." },
        ],
      },
    });
    const paged = await ctx.call(`${S}/proposals/${branch.id}/blocks?limit=1`, ctx.auth);
    expect(paged.body).toMatchObject({ total: 2, nextOffset: 1, groups: [{ ops: [0] }] });
    expect((await ctx.call(`${S}/proposals/${branch.id}/blocks?limit=x`, ctx.auth)).status).toBe(
      400,
    );
    expect((await ctx.call(`${S}/proposals/prop_nope000001/blocks`, ctx.auth)).status).toBe(404);
    // Signed out: refused like the other reads.
    expect((await ctx.call(`${S}/proposals/${branch.id}/blocks`)).status).toBe(401);
  });

  it("lists a run's open page proposals with its child runs' (E7)", async () => {
    const store = ctx.store();
    const site = await store.getSite(ctx.siteId());
    if (!site) throw new Error("no site");
    const { root, child, other } = await runs();
    const { page } = await store.createPage(site, {
      siteId: site.id,
      path: "/run-review",
      title: "Run review",
      locale: "en",
      status: "draft",
      sections: [surface("sec_01J0E7REVIEW")],
    });
    const write = (runId: string, text: string) =>
      store.pageProposals.land({
        siteId: site.id,
        nodeId: page.id,
        actor: robot,
        runId,
        landing: "run_branch",
        ops: [{ op: "replace", path: "/sections/0/components/1/props/text", value: text }],
      });
    const mine = await write(root, "Hello, root");
    const sub = await write(child, "Hello, child");
    await write(other, "Hello, other");
    const S = `/api/sites/${site.id}`;
    const listed = (await ctx.call(`${S}/page-proposals?runId=${root}`, ctx.auth)).body as Listed;
    expect(listed.items.map((i) => i.proposal.id).sort()).toEqual([sub.id, mine.id].sort());
    expect([...(listed.runs?.ids ?? [])].sort()).toEqual([root, child].sort());
    expect(
      (await ctx.call(`${S}/page-proposals?runId=${root}&status=accepted`, ctx.auth)).status,
    ).toBe(400);
  });

  it("lists the runs to review, child runs grouped under their root, paged (E10)", async () => {
    const store = ctx.store();
    const siteId = ctx.siteId();
    const S = `/api/sites/${siteId}`;
    const list = async (query = "") => {
      const res = await ctx.call(`${S}/proposals/runs${query}`, ctx.auth);
      expect(res.status).toBe(200);
      return res.body as RunsListed;
    };
    // Below `coordination` the review is off: nothing listed.
    expect(await list()).toEqual({ level: "off", items: [], total: 0, truncated: false });
    await new LiveSettingsStore(store.sql).save(siteId, "coordination", 0, person.id);
    expect(await list()).toEqual({ level: "coordination", items: [], total: 0, truncated: false });

    const { root, child, other } = await runs("Launch");
    const site = await store.getSite(siteId);
    if (!site) throw new Error("no site");
    const { page } = await store.createPage(site, {
      siteId,
      path: "/runs-to-review",
      title: "Runs to review",
      locale: "en",
      status: "draft",
      sections: [surface("sec_01J0E10REVIEW")],
    });
    const entry = await store.createContentEntry(
      {
        siteId,
        collection: "posts",
        slug: "runs-to-review",
        locale: "en",
        status: "draft",
        title: "Runs to review",
        body: { format: "markdown", value: "# Title\n\nFirst.\n\nSecond.\n" },
        fields: {},
        tags: [],
        author: person,
      },
      { writer: { actor: person, via: "studio" } },
    );
    const [, b1, b2] = (await currentBlocks(entry.body.value, entry.body.blocks)).map((b) => b.id);
    const body = (runId: string | undefined, block: string, markdown: string) =>
      runId
        ? store.proposals.land({
            siteId,
            nodeId: entry.id,
            actor: robot,
            runId,
            landing: "run_branch",
            ops: [{ op: "replace", block, markdown }],
          })
        : store.proposals.create({
            siteId,
            nodeId: entry.id,
            actor: robot,
            ops: [{ op: "replace", block, markdown }],
          });
    const onPage = (runId: string, text: string) =>
      store.pageProposals.land({
        siteId,
        nodeId: page.id,
        actor: robot,
        runId,
        landing: "run_branch",
        ops: [{ op: "replace", path: "/sections/0/components/1/props/text", value: text }],
      });
    await body(root, b1 as string, "First, by the root.");
    await body(child, b2 as string, "Second, by the child.");
    await onPage(child, "Hello, child");
    await onPage(other, "Hello, other");
    // Not listed: a proposal no run filed, and a decided one.
    await body(undefined, b1 as string, "First, by hand.");
    const decided = await body("run_01J0E10DONE01", b2 as string, "Decided.");
    await store.proposals.reject(decided.id, person);
    // A run `schedule_runs` does not know is its own group.
    const older = "run_01J0E10OLDER1";
    await onPage(older, "Hello, older");

    const all = await list();
    expect(all.total).toBe(3);
    expect(all.truncated).toBe(false);
    expect(all).not.toHaveProperty("nextCursor");
    const at = (id: string) => all.items.find((i) => i.runId === id);
    expect(all.items.map((i) => i.runId).sort()).toEqual([root, other, older].sort());
    expect(at(root)).toMatchObject({
      kind: "session",
      label: "Launch",
      state: "running",
      agent: robot,
      agents: 1,
      runs: 2,
      proposals: 3,
      nodes: 2,
    });
    expect(at(other)).toMatchObject({ kind: "session", runs: 1, proposals: 1, nodes: 1 });
    expect(at(older)).toEqual({
      runId: older,
      agent: robot,
      agents: 1,
      runs: 1,
      proposals: 1,
      nodes: 1,
      newestAt: expect.any(String),
    });
    // Newest first.
    const times = all.items.map((i) => i.newestAt);
    expect([...times].sort().reverse()).toEqual(times);

    // A page at a time, the same total on each.
    const first = await list("?limit=2");
    expect(first.items).toEqual(all.items.slice(0, 2));
    expect(first.total).toBe(3);
    const cursor = encodeURIComponent(first.nextCursor ?? "");
    const second = await list(`?limit=2&cursor=${cursor}`);
    expect(second.items).toEqual(all.items.slice(2));
    expect(second).not.toHaveProperty("nextCursor");
    for (const query of ["limit=0", "limit=51", "limit=x", "cursor=nope", "cursor=%7Cx"])
      expect((await ctx.call(`${S}/proposals/runs?${query}`, ctx.auth)).status).toBe(400);
    // Signed out: refused like the other reads.
    expect((await ctx.call(`${S}/proposals/runs`)).status).toBe(401);
  });
}
