/**
 * RFC-0058 B4b over a real MCP client ↔ server pair: a write a person is in the way of lands as a
 * proposal or the run's branch (a page's since C3), a field write is held back, over-budget writes carry
 * `slow_down`, `live.maxAgents` refuses one agent too many, and a checkpoint that dropped an op
 * tells its agent on its next reply on the node. A filed page proposal waits for the room's next
 * batch as `notice {code: "proposal_filed"}` for its people (#627), once.
 */
import { AuditLog, type Principal } from "@cloudhal/agent-runtime";
import type { ContentEntry, LiveActor, Page } from "@cloudhal/core-contracts";
import {
  LiveSettingsStore,
  SiteGraphStore,
  type SiteGraphStoreOptions,
  seedStarterSite,
} from "@cloudhal/core-ts";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { beforeEach, describe, expect, it } from "vitest";
import { proposalFrames } from "../src/live-room.ts";
import { createCloudhalMcpServer } from "../src/server.ts";
import { liveRooms, type Rooms } from "./live-room-fixture.ts";

const person = { id: "user_owner00001", userId: "u1", role: "owner" as const, name: "Ada" };
const ada: LiveActor = {
  kind: "human",
  id: person.id,
  name: "Ada",
  color: "#2f6fdb",
  client: "studio",
};
const one = { kind: "agent" as const, id: "agent_writer0001", name: "One" };
const two = { kind: "agent" as const, id: "agent_writer0002", name: "Two" };

type Structured = Record<string, unknown>;
type Notice = { code: string; reason?: string; seqs?: number[]; dropped?: boolean };

describe("landings (B4b)", () => {
  let sql: BetterSqlite3Driver;
  let options: SiteGraphStoreOptions;
  let store: SiteGraphStore;
  let siteId: string;
  let entry: ContentEntry;
  let rooms: Rooms;

  beforeEach(async () => {
    sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    options = { sql, blobs: new MemoryBlobStore() };
    store = new SiteGraphStore(options);
    siteId = (await seedStarterSite(store, { name: "Live", slug: "live" })).id;
    const author = { kind: "human" as const, id: "user_author0001", name: "Bo" };
    const paragraphs = Array.from({ length: 24 }, (_, i) => `Para ${i}.`).join("\n\n");
    entry = await store.createContentEntry(
      {
        siteId,
        collection: "posts",
        slug: "landing",
        locale: "en",
        status: "draft",
        title: "Landing",
        body: { format: "markdown", value: `${paragraphs}\n` },
        fields: {},
        tags: [],
        author,
      },
      { writer: { actor: author, via: "studio" } },
    );
    rooms = liveRooms(options);
  });

  const settings = async (maxAgents?: number) =>
    new LiveSettingsStore(sql).update(siteId, {
      live: "coordination",
      rev: 0,
      by: person.id,
      ...(maxAgents !== undefined ? { maxAgents } : {}),
    });

  async function connect(actor: typeof one) {
    const principal: Principal = { actor, scopes: ["*"], mode: "auto", person };
    const server = createCloudhalMcpServer({
      store,
      principal,
      audit: new AuditLog(sql),
      stateKey: "live-test-key-at-least-thirty-two-bytes-long",
      live: rooms.rooms,
    });
    const mcp = new Client({ name: "Claude", version: "1.0.0" });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await server.connect(st);
    await mcp.connect(ct);
    return async (name: string, args: Record<string, unknown>) => {
      const res = await mcp.callTool({ name, arguments: args });
      const text = (res.content as { text?: string }[])[0]?.text ?? "";
      return {
        error: res.isError === true,
        text,
        data: (res.structuredContent ?? {}) as Structured,
      };
    };
  }

  const entryNode = () => ({ kind: "entry" as const, id: entry.id });
  const blocks = () => entry.body.blocks ?? [];
  const replace = (i: number, markdown: string) => ({
    op: "replace",
    block: blocks()[i]?.id,
    ifHash: blocks()[i]?.hash,
    markdown,
  });
  /** Ada opens the node in Studio and works at `at` (or only views it). */
  const adaAt = (node: { kind: "entry" | "page"; id: string }, at?: Record<string, unknown>) => {
    const { room } = rooms.sideOf(siteId, node);
    room.join("conn_ada0001", ada);
    if (at)
      expect(
        room.receive("conn_ada0001", {
          schemaVersion: 1,
          kind: "presence",
          at: { siteId, node, ...at },
          activity: "editing",
        }),
      ).toMatchObject({ ok: true });
  };

  it("files a write over the block a person is in as a proposal, and changes nothing", async () => {
    await settings();
    adaAt(entryNode(), { field: "body", block: blocks()[0]?.id });
    const call = await connect(one);
    const res = await call("edit_body", {
      siteId,
      entryId: entry.id,
      rev: entry.rev,
      ops: [replace(0, "Mine.")],
    });
    expect(res.error, res.text).toBe(false);
    expect(res.data.proposal).toMatchObject({ status: "open" });
    expect(res.data.notices).toContainEqual(
      expect.objectContaining({ code: "downgraded_to_proposal", reason: "occupied" }),
    );
    const [filed] = await store.proposals.list(siteId, { nodeId: entry.id });
    expect(filed).toMatchObject({ landing: "proposal", actor: { id: one.id } });
    expect(rooms.writesOf(entryNode()).pending).toBe(0);
    // A block nobody is in still applies through the room.
    const other = await call("edit_body", {
      siteId,
      entryId: entry.id,
      rev: entry.rev,
      ops: [replace(5, "Five.")],
    });
    expect(other.data).toMatchObject({ seq: 1, pending: true });
  });

  it("gathers a big run's writes into one branch while a person is on the body, with slow_down", async () => {
    await settings();
    adaAt(entryNode());
    const call = await connect(one);
    const opened = await call("open_run", { siteId, label: "Copy pass" });
    const runId = opened.data.runId as string;
    const ops = Array.from({ length: 21 }, (_, i) => replace(i, `New ${i}.`));
    const first = await call("edit_body", {
      siteId,
      entryId: entry.id,
      rev: entry.rev,
      runId,
      ops,
    });
    expect(first.error, first.text).toBe(false);
    // One call bigger than the burst passes on a full bucket and leaves it in debt.
    const notices = first.data.notices as Notice[];
    expect(notices).not.toContainEqual(expect.objectContaining({ code: "slow_down" }));
    expect(notices).toContainEqual(
      expect.objectContaining({ code: "downgraded_to_proposal", reason: "run_branch" }),
    );
    const branch = first.data.proposal as { id: string };
    const second = await call("edit_body", {
      siteId,
      entryId: entry.id,
      rev: entry.rev,
      runId,
      ops: [replace(22, "Twenty-two.")],
    });
    expect(second.error, second.text).toBe(false);
    expect(second.data.proposal).toEqual({ id: branch.id, status: "open" });
    // Over budget is never an error: the write went on, and the reply says to slow down.
    expect(second.data.notices).toContainEqual(expect.objectContaining({ code: "slow_down" }));
    const filed = await store.proposals.get(branch.id);
    expect(filed).toMatchObject({ runId, landing: "run_branch" });
    expect(filed?.ops).toHaveLength(22);
    expect((await store.getContentEntry(entry.id))?.rev).toBe(entry.rev);
  });

  it("holds a field write a person is in, with the reason", async () => {
    await settings();
    adaAt(entryNode(), { field: "title" });
    const call = await connect(one);
    const held = await call("update_entry", {
      siteId,
      entryId: entry.id,
      rev: entry.rev,
      title: "Theirs",
    });
    expect(held.error).toBe(true);
    expect(held.text).toMatch(/^conflict: /);
    expect(held.text).toMatch(/fields take no proposals/);
    expect(held.text).toMatch(/claim_work/);
    expect((await store.getContentEntry(entry.id))?.title).toBe(entry.title);
  });

  it("files a patch_draft a person is in as a page proposal once, even when the log replays", async () => {
    await settings();
    const home = (await store.listPages(siteId)).find((p) => p.path === "/") as Page;
    const node = { kind: "page" as const, id: home.id };
    adaAt(node, { pointer: "/sections/0" });
    const call = await connect(one);
    const heading = { op: "replace", path: "/sections/0/heading", value: "Theirs" };
    const res = await call("patch_draft", {
      siteId,
      pageId: home.id,
      rev: home.rev,
      ops: [heading],
    });
    expect(res.error, res.text).toBe(false);
    expect(res.data.proposal).toMatchObject({ status: "open" });
    expect(res.data.notices).toContainEqual(
      expect.objectContaining({ code: "downgraded_to_proposal", reason: "occupied" }),
    );
    const filed = await store.pageProposals.list(siteId, { nodeId: home.id });
    expect(filed).toHaveLength(1);
    expect(filed[0]).toMatchObject({
      id: (res.data.proposal as { id: string }).id,
      landing: "proposal",
      actor: { id: one.id },
      baseRev: home.rev,
    });
    expect(rooms.writesOf(node).pending).toBe(0);
    // #627: the room's next batch tells its people, once.
    let seq = 40;
    expect(proposalFrames(rooms.writesOf(node), () => ++seq)).toEqual([
      {
        schemaVersion: 1,
        kind: "notice",
        seq: 41,
        code: "proposal_filed",
        proposalId: filed[0]?.id,
        by: expect.objectContaining({ kind: "agent", id: one.id }),
      },
    ]);
    expect(proposalFrames(rooms.writesOf(node), () => ++seq)).toEqual([]);
    // The same call again files nothing.
    const again = await call("patch_draft", {
      siteId,
      pageId: home.id,
      rev: home.rev,
      ops: [heading],
    });
    expect(again.error).toBe(true);
    expect(again.text).toMatch(/filed as a proposal a moment ago/);
    // A write on a section nobody is in applies through the room; an outside save then makes
    // the checkpoint lose its CAS, and the room applies its log again.
    const applied = await call("patch_draft", {
      siteId,
      pageId: home.id,
      rev: home.rev,
      ops: [{ op: "replace", path: "/sections/1/limit", value: 3 }],
    });
    expect(applied.data, applied.text).toMatchObject({ seq: 1, pending: true });
    const current = (await store.getPage(home.id)) as Page;
    await store.updatePage({ ...current, title: "Outside" });
    // The first checkpoint loses its CAS and the room applies its log again; the next one lands.
    await rooms.advance(3_000);
    expect(rooms.writesOf(node).pending).toBe(1);
    await rooms.advance(3_000);
    expect(rooms.writesOf(node).pending).toBe(0);
    const saved = (await store.getPage(home.id)) as Page;
    expect(saved.title).toBe("Outside");
    expect(saved.sections[1]).toMatchObject({ limit: 3 });
    expect(saved.sections[0]).toEqual(home.sections[0]);
    // The proposal was filed once: the replay applied the log, it filed nothing.
    expect(await store.pageProposals.list(siteId, { status: "all" })).toHaveLength(1);
    expect(rooms.writesOf(node).takeFiled()).toEqual([]);
    // A person accepts it onto the page as it is now.
    const accepted = await store.pageProposals.accept(filed[0]?.id as string, {
      kind: "human",
      id: person.id,
      name: "Ada",
    });
    expect(accepted.proposal.status).toBe("accepted");
    expect(accepted.page.sections[0]).toMatchObject({ heading: "Theirs" });
    expect(accepted.page.sections[1]).toMatchObject({ limit: 3 });
    expect(accepted.page.title).toBe("Outside");
  });

  it("refuses one agent past live.maxAgents on the node", async () => {
    await settings(1);
    const a = await connect(one);
    const b = await connect(two);
    const first = await a("edit_body", {
      siteId,
      entryId: entry.id,
      rev: entry.rev,
      ops: [replace(0, "A.")],
    });
    expect(first.error, first.text).toBe(false);
    const second = await b("edit_body", {
      siteId,
      entryId: entry.id,
      rev: entry.rev,
      ops: [replace(1, "B.")],
    });
    expect(second.error).toBe(true);
    expect(second.text).toMatch(/^too_many_agents: /);
  });

  it("tells an agent its op was dropped at the checkpoint, on its next reply on the node", async () => {
    await settings();
    const call = await connect(one);
    const res = await call("edit_body", {
      siteId,
      entryId: entry.id,
      rev: entry.rev,
      ops: [replace(0, "Mine.")],
    });
    expect(res.data).toMatchObject({ seq: 1, pending: true });
    // A person's save outside the room changes the same block first.
    const current = (await store.getContentEntry(entry.id)) as ContentEntry;
    await store.updateContentEntry(
      {
        ...current,
        body: { ...current.body, value: current.body.value.replace("Para 0.", "Theirs.") },
      },
      { writer: { actor: { kind: "human", id: person.id, name: "Ada" }, via: "studio" } },
    );
    await rooms.advance(3_000);
    expect((await store.getContentEntry(entry.id))?.body.value).toMatch(/^Theirs\./);
    const read = await call("get_entry", { siteId, entryId: entry.id });
    expect(read.error, read.text).toBe(false);
    expect(read.data.notices).toEqual([{ code: "save_refused", seqs: [1], dropped: true }]);
    // Told once.
    expect((await call("get_entry", { siteId, entryId: entry.id })).data).not.toHaveProperty(
      "notices",
    );
  });
});
