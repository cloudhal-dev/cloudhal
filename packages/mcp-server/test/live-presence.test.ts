/**
 * RFC-0058 A6: agents' presence derived from their MCP calls (the touch, its budget and the read
 * coalescing), session runs (`open_run`/`close_run`, nesting, `runId` on calls) and
 * `get_activity`, over a real MCP client ↔ server pair with fake rooms.
 */
import { AuditLog, type Principal } from "@cloudhal/agent-runtime";
import type { LivePresence } from "@cloudhal/core-contracts";
import { LiveSettingsStore, SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { beforeEach, describe, expect, it } from "vitest";
import {
  LiveMemory,
  type LiveRooms,
  type LiveTouch,
  type LobbyView,
  READ_TOUCH_GAP_MS,
  type RoomView,
  TOUCH_BUDGET_MS,
  withinBudget,
} from "../src/live.ts";
import { commonPointer, locatorOf, oneBlock } from "../src/live-locator.ts";
import { createCloudhalMcpServer } from "../src/server.ts";

const agent = { kind: "agent" as const, id: "agent_orchestr01", name: "Claude" };
const subAgent = { kind: "agent" as const, id: "agent_subagent01", name: "Helper" };
const person = { id: "user_owner00001", userId: "u1", role: "owner" as const, name: "Ada" };

interface Fake {
  rooms: LiveRooms;
  touches: LiveTouch[];
  closed: string[];
  clock: { at: number };
  room: RoomView;
  lobby: LobbyView;
  hang: boolean;
}

function fakeRooms(): Fake {
  const clock = { at: Date.parse("2026-12-07T10:00:00.000Z") };
  const fake: Fake = {
    touches: [],
    closed: [],
    clock,
    room: { seq: 0, presence: [], runs: [] },
    lobby: { seq: 0, nodes: [], runs: [] },
    hang: false,
    rooms: undefined as unknown as LiveRooms,
  };
  fake.rooms = {
    memory: new LiveMemory(() => clock.at),
    touch: (touch) => {
      if (fake.hang) return new Promise<boolean>(() => {});
      fake.touches.push(touch);
      return Promise.resolve(true);
    },
    closeRun: async (_siteId, runId) => {
      fake.closed.push(runId);
    },
    room: async () => fake.room,
    lobby: async () => fake.lobby,
  };
  return fake;
}

type Structured = Record<string, unknown>;

describe("derived agent presence, session runs and get_activity", () => {
  let sql: BetterSqlite3Driver;
  let store: SiteGraphStore;
  let audit: AuditLog;
  let siteId: string;
  let pageId: string;
  let fake: Fake;

  beforeEach(async () => {
    sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
    audit = new AuditLog(sql);
    siteId = (await seedStarterSite(store, { name: "Live", slug: "live" })).id;
    pageId = ((await store.listPages(siteId))[0] as { id: string }).id;
    await new LiveSettingsStore(sql).save(siteId, "presence", 0, "user_owner00001");
    fake = fakeRooms();
  });

  async function connect(
    opts: { principal?: Principal; live?: LiveRooms | null; client?: string } = {},
  ) {
    const server = createCloudhalMcpServer({
      store,
      principal: opts.principal ?? { actor: agent, scopes: ["*"], mode: "edits", person },
      audit,
      stateKey: "live-test-key-at-least-thirty-two-bytes-long",
      ...(opts.live === null ? {} : { live: opts.live ?? fake.rooms }),
    });
    const client = new Client({ name: opts.client ?? "Claude", version: "1.0.0" });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await server.connect(st);
    await client.connect(ct);
    const call = async (name: string, args: Record<string, unknown>) => {
      const res = await client.callTool({ name, arguments: args });
      const text = (res.content as { text?: string }[])[0]?.text ?? "";
      return { error: res.isError === true, text, data: res.structuredContent as Structured };
    };
    return { call };
  }

  it("a read touches its node once per 10 s, a write always, as the credential's actor", async () => {
    const { call } = await connect();
    expect((await call("get_page", { siteId, pageId })).error).toBe(false);
    await call("get_page", { siteId, pageId });
    expect(fake.touches).toHaveLength(1);
    expect(fake.touches[0]).toMatchObject({
      actor: {
        kind: "agent",
        id: agent.id,
        name: "Claude",
        mode: "edits",
        client: "mcp Claude",
        principal: { kind: "human", id: person.id, name: "Ada" },
      },
      at: { siteId, node: { kind: "page", id: pageId } },
      call: { tool: "get_page" },
    });
    expect(fake.touches[0]?.actor.color).toMatch(/^#[0-9a-f]{6}$/);
    fake.clock.at += READ_TOUCH_GAP_MS;
    await call("get_page", { siteId, pageId });
    expect(fake.touches).toHaveLength(2);
    // A write always touches; a create's node comes from its result.
    for (const slug of ["one", "two"])
      await call("create_entry", { siteId, slug, title: slug, body: "Hello." });
    const writes = fake.touches.slice(2);
    expect(writes.map((t) => [t.call.tool, t.at.node.kind])).toEqual([
      ["create_entry", "entry"],
      ["create_entry", "entry"],
    ]);
    // A call that names no node touches nothing.
    await call("list_pages", { siteId });
    expect(fake.touches).toHaveLength(4);
  });

  it("refused calls touch too; approval waits show as waiting_approval", async () => {
    const reader = await connect({
      principal: { actor: subAgent, scopes: ["content:read"], mode: "edits" },
    });
    const page = await store.getPage(pageId);
    const refused = await reader.call("update_page", {
      siteId,
      pageId,
      rev: page?.rev,
      title: "X",
    });
    expect(refused.error).toBe(true);
    expect(fake.touches.map((t) => t.call.tool)).toEqual(["update_page"]);
    const manual = await connect({
      principal: { actor: agent, scopes: ["*"], mode: "manual" },
    });
    await manual.call("update_page", { siteId, pageId, rev: page?.rev, title: "Y" });
    expect(fake.touches[1]?.call).toEqual({ tool: "update_page", activity: "waiting_approval" });
  });

  it("sends nothing with live off, without rooms, or for people", async () => {
    await new LiveSettingsStore(sql).save(siteId, "off", 1, "user_owner00001");
    const { call } = await connect();
    await call("get_page", { siteId, pageId });
    expect(fake.touches).toHaveLength(0);
    expect((await call("get_activity", { siteId })).data).toMatchObject({ live: "off" });
    await new LiveSettingsStore(sql).save(siteId, "presence", 2, "user_owner00001");
    fake.clock.at += 60_000;
    const human = await connect({
      principal: { actor: { kind: "human", id: person.id }, scopes: ["*"], person },
    });
    await human.call("get_page", { siteId, pageId });
    expect(fake.touches).toHaveLength(0);
    const local = await connect({ live: null });
    expect((await local.call("get_activity", { siteId })).data).toMatchObject({
      live: "presence",
      available: false,
    });
  });

  it("never holds a call up past the touch budget", async () => {
    fake.hang = true;
    const { call } = await connect();
    const started = Date.now();
    const res = await call("create_entry", { siteId, slug: "slow", title: "Slow", body: "Hi." });
    expect(res.error).toBe(false);
    expect(Date.now() - started).toBeLessThan(TOUCH_BUDGET_MS + 1_000);
    expect(await withinBudget(() => Promise.reject(new Error("x")), "late", 50)).toBe("late");
    expect(await withinBudget(() => new Promise<string>(() => {}), "late", 50)).toBe("late");
  });

  it("opens, nests and closes session runs; runId attaches calls of the same key only", async () => {
    const { call } = await connect();
    const root = await call("open_run", { siteId, label: "Launch post" });
    expect(root.error, root.text).toBe(false);
    const runId = root.data.runId as string;
    expect(root.data).toMatchObject({ siteId, label: "Launch post", idleMinutes: 30 });
    const sub = await connect({
      principal: { actor: subAgent, scopes: ["*"], mode: "edits" },
      client: "Claude sub-agent",
    });
    const child = await sub.call("open_run", { siteId, parentRunId: runId, label: "§3" });
    expect(child.error, child.text).toBe(false);
    const childId = child.data.runId as string;
    // The parent must be an open run of the same site.
    const other = (await seedStarterSite(store, { name: "Other", slug: "other" })).id;
    expect((await sub.call("open_run", { siteId: other, parentRunId: runId })).text).toMatch(
      /^not_found: parentRunId/,
    );
    expect((await call("open_run", { siteId, label: "bad‮label" })).error).toBe(true);
    // A call with the child's runId shows under it, with the run for the room.
    await sub.call("get_page", { siteId, pageId, runId: childId });
    expect(fake.touches.at(-1)).toMatchObject({
      actor: { id: subAgent.id, runId: childId, client: "mcp Claude sub-agent" },
      run: { runId: childId, parentRunId: runId, label: "§3" },
    });
    const rows = await audit.list({ siteId, tool: "get_page" });
    expect(rows[0]?.runId).toBe(childId);
    // Another key's run, or a run of another site, is refused.
    expect((await call("get_page", { siteId, pageId, runId: childId })).text).toMatch(/^run: /);
    expect((await sub.call("list_pages", { siteId: other, runId: childId })).text).toMatch(
      /^run: /,
    );
    // Closing: only the opener; the rooms are told.
    expect((await sub.call("close_run", { runId })).text).toMatch(/^not_found/);
    expect((await call("close_run", { runId })).data).toEqual({ runId, closed: true });
    expect(fake.closed).toEqual([runId]);
    expect((await call("close_run", { runId })).data).toEqual({ runId, closed: false });
    expect((await call("get_page", { siteId, pageId, runId })).text).toMatch(/^run: /);
    // A child cannot open under the closed run.
    expect((await sub.call("open_run", { siteId, parentRunId: runId })).error).toBe(true);
  });

  it("get_activity groups a node's presence by run and lists its free scopes", async () => {
    const { call } = await connect();
    const created = await call("create_entry", {
      siteId,
      slug: "doc",
      title: "Doc",
      body: "# One\n\nFirst.\n\nSecond.",
    });
    const entryId = (created.data.entry as { id: string }).id;
    const entry = await store.getContentEntry(entryId);
    const blocks = (entry?.body.blocks ?? []).map((b) => b.id);
    expect(blocks.length).toBe(3);
    const at = { siteId, node: { kind: "entry" as const, id: entryId } };
    const since = "2026-12-07T10:00:00.000Z";
    const presence: LivePresence[] = [
      {
        actor: { ...agent, color: "#2563eb", runId: "run_parent0001" },
        at: { ...at, field: "body", block: blocks[0] as string },
        activity: "editing",
        step: "edit_body · 1 op",
        since,
      },
      {
        actor: { ...subAgent, color: "#16a34a", runId: "run_child00001" },
        at: { ...at, field: "title" },
        activity: "editing",
        since,
      },
      {
        actor: { kind: "human", id: person.id, name: "Ada", color: "#d97706" },
        at,
        activity: "viewing",
        since,
      },
    ];
    fake.room = {
      seq: 7,
      presence,
      runs: [
        { runId: "run_parent0001", label: "Launch" },
        { runId: "run_child00001", parentRunId: "run_parent0001" },
      ],
    };
    const res = await call("get_activity", { siteId, node: { kind: "entry", id: entryId } });
    expect(res.error, res.text).toBe(false);
    expect(res.data).toMatchObject({
      live: "presence",
      node: { kind: "entry", id: entryId },
      seq: 7,
      present: 3,
      runs: [
        {
          runId: "run_parent0001",
          label: "Launch",
          entries: [{ actor: { id: agent.id }, block: blocks[0], step: "edit_body · 1 op" }],
          children: [{ runId: "run_child00001", entries: [{ field: "title" }] }],
        },
      ],
      loose: [{ actor: { kind: "human", name: "Ada" }, activity: "viewing" }],
      free: { basis: "presence", fields: ["summary"], blocks: blocks.slice(1) },
    });
    expect(
      (await call("get_activity", { siteId, node: { kind: "entry", id: "ent_missing0001" } })).text,
    ).toMatch(/^not_found/);
    fake.lobby = {
      seq: 3,
      nodes: [{ siteId, node: at.node, presence, runs: fake.room.runs }],
      runs: fake.room.runs,
    };
    expect((await call("get_activity", { siteId })).data).toMatchObject({
      live: "presence",
      nodes: [
        {
          node: at.node,
          people: 1,
          agents: 2,
          activities: { editing: 2, viewing: 1 },
          runIds: ["run_parent0001", "run_child00001"],
        },
      ],
      runs: fake.room.runs,
    });
  });

  it("locators are as precise as the arguments", () => {
    const blk = "blk_AAAAAAAA01";
    expect(
      oneBlock([
        { op: "replace", block: blk },
        { op: "insert", after: blk },
      ]),
    ).toBe(blk);
    expect(oneBlock([{ block: blk }, { block: "blk_BBBBBBBB02" }])).toBeUndefined();
    expect(commonPointer([{ path: "/sections/2/props/title" }, { path: "/sections/2/id" }])).toBe(
      "/sections/2",
    );
    expect(commonPointer([{ path: "/sections/-" }])).toBe("/sections");
    expect(commonPointer([{ path: "/title" }, { path: "/sections/0" }])).toBeUndefined();
    expect(
      locatorOf("edit_body", { entryId: "ent_000000001", ops: [{ block: blk }] }, "site_0000001"),
    ).toEqual({
      siteId: "site_0000001",
      node: { kind: "entry", id: "ent_000000001" },
      field: "body",
      block: blk,
    });
    expect(locatorOf("list_pages", {}, "site_0000001")).toBeUndefined();
  });
});
