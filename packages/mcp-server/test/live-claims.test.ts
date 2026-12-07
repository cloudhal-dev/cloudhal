/**
 * RFC-0058 B3: the claim, plan and Stop tools over a real MCP client ↔ server pair, with rooms
 * that run core-ts's `Coordination` per node (what the Durable Object and Node rooms hold).
 */
import { AuditLog, type Principal } from "@cloudhal/agent-runtime";
import type { LiveActor } from "@cloudhal/core-contracts";
import {
  type LiveLevel,
  LiveSettingsStore,
  SiteGraphStore,
  seedStarterSite,
} from "@cloudhal/core-ts";
import { Coordination, type CoordRequest } from "@cloudhal/core-ts/live";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { beforeEach, describe, expect, it } from "vitest";
import { LiveMemory, type LiveNode, type LiveRooms } from "../src/live.ts";
import { createCloudhalMcpServer } from "../src/server.ts";

const person = { id: "user_owner00001", userId: "u1", role: "owner" as const, name: "Ada" };
const author = { id: "user_author0001", userId: "u2", role: "author" as const, name: "Bo" };
const orchestrator = { kind: "agent" as const, id: "agent_orchestr01", name: "Claude" };
const helper = { kind: "agent" as const, id: "agent_subagent01", name: "Helper" };
const proposer = { kind: "agent" as const, id: "agent_proposer01", name: "Proposer" };

interface FakeRooms {
  rooms: LiveRooms;
  requests: CoordRequest[];
  stops: { runIds: string[]; by: LiveActor }[];
}

function fakeRooms(): FakeRooms {
  const at = { now: Date.parse("2026-12-08T10:00:00.000Z") };
  const byNode = new Map<string, Coordination>();
  let seq = 0;
  let n = 0;
  const room = (siteId: string, node: LiveNode) => {
    const key = `${node.kind}:${node.id}`;
    let c = byNode.get(key);
    if (!c) {
      c = new Coordination({
        siteId,
        node,
        now: () => at.now,
        nextSeq: () => ++seq,
        newClaimId: () => `clm_fake${String(++n).padStart(4, "0")}`,
        newItemId: () => `wki_fake${String(++n).padStart(4, "0")}`,
      });
      byNode.set(key, c);
    }
    return c;
  };
  const fake: FakeRooms = { requests: [], stops: [], rooms: undefined as unknown as LiveRooms };
  fake.rooms = {
    memory: new LiveMemory(() => at.now),
    touch: async () => true,
    closeRun: async () => {},
    room: async () => ({ seq, presence: [], runs: [] }),
    lobby: async () => ({ seq, nodes: [], runs: [] }),
    coord: async (siteId, node, request) => {
      fake.requests.push(request);
      const answer = room(siteId, node).apply(request);
      return request.op === "view" ? { ...answer, room: { seq, presence: [], runs: [] } } : answer;
    },
    stop: async (_siteId, runIds, by) => {
      fake.stops.push({ runIds, by });
      for (const c of byNode.values()) c.stop(by, runIds);
    },
  };
  return fake;
}

type Structured = Record<string, unknown>;

describe("claim_work, plan_work, takeover_claim and stop_run", () => {
  let sql: BetterSqlite3Driver;
  let store: SiteGraphStore;
  let audit: AuditLog;
  let siteId: string;
  let entryId: string;
  let blocks: string[];
  let fake: FakeRooms;

  let rev = 0;
  const level = async (to: LiveLevel) => {
    await new LiveSettingsStore(sql).save(siteId, to, rev, person.id);
    rev++;
  };

  beforeEach(async () => {
    sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
    audit = new AuditLog(sql);
    siteId = (await seedStarterSite(store, { name: "Live", slug: "live" })).id;
    const ada = { kind: "human" as const, id: person.id, name: "Ada" };
    const entry = await store.createContentEntry(
      {
        siteId,
        collection: "posts",
        slug: "launch",
        locale: "en",
        status: "draft",
        title: "Launch",
        body: { format: "markdown", value: "One.\n\nTwo.\n\nThree.\n" },
        fields: {},
        tags: [],
        author: ada,
      },
      { writer: { actor: ada, via: "studio" } },
    );
    entryId = entry.id;
    blocks = ((await store.getContentEntry(entryId))?.body.blocks ?? []).map((b) => b.id);
    rev = 0;
    await level("coordination");
    fake = fakeRooms();
  });

  async function connect(principal: Principal, client = "Claude") {
    const server = createCloudhalMcpServer({
      store,
      principal,
      audit,
      stateKey: "live-test-key-at-least-thirty-two-bytes-long",
      live: fake.rooms,
    });
    const mcp = new Client({ name: client, version: "1.0.0" });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await server.connect(st);
    await mcp.connect(ct);
    return async (name: string, args: Record<string, unknown>) => {
      const res = await mcp.callTool({ name, arguments: args });
      const text = (res.content as { text?: string }[])[0]?.text ?? "";
      return { error: res.isError === true, text, data: res.structuredContent as Structured };
    };
  }
  const target = () => ({ kind: "entry", id: entryId });
  const blockScope = (i: number) => [{ field: "body", block: blocks[i] }];

  it("claims, conflicts, queues and lists claims in get_activity's free part", async () => {
    expect(blocks.length).toBeGreaterThanOrEqual(3);
    const a = await connect({ actor: orchestrator, scopes: ["*"], mode: "auto", person });
    const b = await connect({ actor: helper, scopes: ["*"], mode: "auto", person });
    const mine = await a("claim_work", {
      siteId,
      target: target(),
      scope: blockScope(0),
      intent: "Tighten the intro",
      mode: "exclusive",
      ttlSec: 300,
    });
    expect(mine.error).toBe(false);
    expect(mine.data).toMatchObject({
      status: "granted",
      claim: { mode: "exclusive", intent: "Tighten the intro", fence: { rev: expect.any(Number) } },
    });
    const claim = mine.data.claim as { id: string; fence: { hashes?: Record<string, string> } };
    expect(Object.keys(claim.fence.hashes ?? {})).toEqual([blocks[0]]);
    // The room saw the agent as presence shows it, with a request id and no role: an agent never
    // carries its key creator's role (RFC-0058 §6), its mode decides.
    expect(fake.requests[0]).toMatchObject({
      actor: { kind: "agent", id: orchestrator.id, mode: "auto", client: "mcp Claude" },
      requestId: expect.stringMatching(/^[A-Za-z0-9]{32}$/),
      touch: { call: { tool: "claim_work" } },
    });
    expect(fake.requests[0]).not.toHaveProperty("role");

    const clash = await b("claim_work", {
      siteId,
      target: target(),
      scope: blockScope(0),
      intent: "Also the intro",
      ttlSec: 120,
    });
    expect(clash.data).toMatchObject({ status: "conflict", holders: [{ id: orchestrator.id }] });
    expect((clash.data.free as { block?: string }[]).map((f) => f.block)).toContain(blocks[1]);
    const queued = await b("claim_work", {
      siteId,
      target: target(),
      scope: blockScope(0),
      intent: "Also the intro",
      ttlSec: 120,
      wait: true,
    });
    expect(queued.data).toMatchObject({ status: "queued", position: 1 });

    const seen = await b("get_activity", { siteId, node: target() });
    const free = seen.data.free as {
      basis: string;
      blocks: string[];
      claimed: { claimId: string; intent: string; queue: number }[];
    };
    expect(free.basis).toBe("claims");
    expect(free.blocks).not.toContain(blocks[0]);
    expect(free.claimed).toEqual([
      expect.objectContaining({ claimId: claim.id, intent: "Tighten the intro", queue: 1 }),
    ]);

    // Released: the queued request is granted, and its agent hears so on its next call.
    expect(
      (await a("release_claim", { siteId, target: target(), claimId: claim.id })).data,
    ).toEqual({ status: "released", claimId: claim.id });
    const next = await b("get_activity", { siteId, node: target() });
    expect(next.data.notices).toEqual([expect.objectContaining({ code: "claim_granted" })]);
  });

  it("refuses below coordination, without rooms, and keeps content:propose to soft claims", async () => {
    const args = {
      siteId,
      target: target(),
      scope: blockScope(1),
      intent: "Fix a typo",
      ttlSec: 60,
    };
    await level("presence");
    const a = await connect({ actor: orchestrator, scopes: ["*"], mode: "auto", person });
    expect((await a("claim_work", args)).text).toMatch(/^coordination_off: /);
    expect((await a("plan_work", { siteId, target: target(), items: [] })).error).toBe(true);
    await level("coordination");
    // The isolate remembers the level for 10 s: a fresh room memory reads it again.
    fake = fakeRooms();
    const p = await connect({
      actor: proposer,
      scopes: ["content:read", "content:propose"],
      person,
    });
    expect((await p("claim_work", args)).data).toMatchObject({ status: "granted" });
    expect((await p("claim_work", { ...args, mode: "exclusive" })).text).toMatch(
      /missing scope content:write/,
    );
    expect(
      (
        await p("plan_work", {
          siteId,
          target: target(),
          items: [{ scope: blockScope(2), intent: "Later" }],
        })
      ).text,
    ).toMatch(/missing scope content:write/);
    // An agent in edits mode may not claim exclusively (the room's rule).
    const e = await connect({ actor: helper, scopes: ["*"], mode: "edits", person });
    expect((await e("claim_work", { ...args, mode: "exclusive" })).text).toMatch(/^denied: /);
    // A server without rooms says so.
    const bare = createCloudhalMcpServer({
      store,
      principal: { actor: helper, scopes: ["*"], person },
      audit,
      stateKey: "live-test-key-at-least-thirty-two-bytes-long",
    });
    const mcp = new Client({ name: "x", version: "1" });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await bare.connect(st);
    await mcp.connect(ct);
    const res = await mcp.callTool({ name: "claim_work", arguments: args });
    expect((res.content as { text: string }[])[0]?.text).toMatch(/^room_unavailable: /);
  });

  it("plans work, takes an item, updates it, and an own-limited author plans only their own", async () => {
    const a = await connect({ actor: orchestrator, scopes: ["*"], mode: "auto", person });
    const plan = await a("plan_work", {
      siteId,
      target: target(),
      items: [
        { scope: blockScope(0), intent: "Intro" },
        { scope: blockScope(1), intent: "Middle", parent: 0 },
      ],
    });
    expect(plan.data).toMatchObject({ status: "planned" });
    const [first, second] = plan.data.items as { id: string; parentId?: string }[];
    expect(second?.parentId).toBe(first?.id);
    const taken = await a("claim_work", {
      siteId,
      target: target(),
      workItemId: first?.id,
      ttlSec: 300,
    });
    expect(taken.data).toMatchObject({
      status: "granted",
      claim: { workItem: first?.id, intent: "Intro" },
    });
    const updated = await a("update_work", {
      siteId,
      target: target(),
      workItemId: second?.id,
      state: "abandoned",
    });
    expect(updated.data).toMatchObject({ status: "updated", item: { state: "abandoned" } });
    expect(
      (await a("update_work", { siteId, target: target(), workItemId: second?.id })).text,
    ).toMatch(/^invalid: /);
    // An author's own-limited agent: not someone else's article.
    const own = await connect({
      actor: helper,
      scopes: ["content:read", "content:write:own"],
      mode: "auto",
      person: author,
    });
    const refused = await own("plan_work", {
      siteId,
      target: target(),
      items: [{ scope: blockScope(2), intent: "Mine?" }],
    });
    expect(refused.text).toMatch(/^denied: /);
  });

  it("takes over a claim; the holder hears taken_over on its next call", async () => {
    const holder = await connect({ actor: helper, scopes: ["*"], mode: "auto", person: author });
    const held = await holder("claim_work", {
      siteId,
      target: target(),
      scope: blockScope(2),
      intent: "Outro",
      ttlSec: 300,
    });
    const claimId = (held.data.claim as { id: string }).id;
    // An agent key whose person is the site's owner is still an agent: no Take over.
    const ownersAgent = await connect({ actor: orchestrator, scopes: ["*"], mode: "auto", person });
    expect(
      (await ownersAgent("takeover_claim", { siteId, target: target(), claimId })).text,
    ).toMatch(/^denied: Take over needs/);
    // The person herself may.
    const editor = await connect({
      actor: { kind: "human", id: person.id, name: "Ada" },
      scopes: ["*"],
      person,
    });
    const taken = await editor("takeover_claim", { siteId, target: target(), claimId });
    expect(taken.data).toMatchObject({ status: "taken" });
    const next = await holder("get_activity", { siteId, node: target() });
    expect(next.data.notices).toEqual([
      expect.objectContaining({ code: "taken_over", claimId, by: expect.anything() }),
    ]);
    // An author's agent may not take over.
    const back = await holder("takeover_claim", {
      siteId,
      target: target(),
      claimId: (taken.data.claim as { id: string }).id,
    });
    expect(back.text).toMatch(/^denied: Take over needs/);
  });

  it("stops a run and its child runs: claims end, later calls answer run_stopped", async () => {
    const a = await connect({ actor: orchestrator, scopes: ["*"], mode: "auto", person: author });
    const b = await connect({ actor: helper, scopes: ["*"], mode: "auto", person: author });
    const root = (await a("open_run", { siteId, label: "Launch" })).data.runId as string;
    const child = (await b("open_run", { siteId, parentRunId: root })).data.runId as string;
    const claim = await b("claim_work", {
      siteId,
      target: target(),
      scope: blockScope(1),
      intent: "Middle",
      ttlSec: 300,
      runId: child,
    });
    expect(claim.data).toMatchObject({ status: "granted", claim: { actor: { runId: child } } });
    // Someone who is neither the run's person nor an editor may not stop it.
    const stranger = await connect({
      actor: proposer,
      scopes: ["content:read"],
      person: { ...author, id: "user_stranger01" },
    });
    expect((await stranger("stop_run", { siteId, runId: root })).text).toMatch(/^denied: /);
    // An agent key of the owner (an editor and above) is no person: it may not stop another
    // person's runs.
    const ownersAgent = await connect({
      actor: { kind: "agent", id: "agent_ownerkey01", name: "Owner's key" },
      scopes: ["*"],
      mode: "auto",
      person,
    });
    expect((await ownersAgent("stop_run", { siteId, runId: root })).text).toMatch(
      /^denied: only the person/,
    );
    expect(fake.stops).toEqual([]);
    // The owner (editor and above) stops the root: both runs end.
    const owner = await connect({
      actor: { kind: "human", id: person.id, name: "Ada" },
      scopes: ["*"],
      person,
    });
    const stop = await owner("stop_run", { siteId, runId: root });
    expect(stop.data).toEqual({ runId: root, runIds: [root, child], stopped: 2 });
    expect(fake.stops).toEqual([
      { runIds: [root, child], by: expect.objectContaining({ kind: "human", id: person.id }) },
    ]);
    const view = await a("get_activity", { siteId, node: target() });
    expect((view.data.free as { claimed: unknown[] }).claimed).toEqual([]);
    // The child's later calls are refused, claims included.
    const again = await b("claim_work", {
      siteId,
      target: target(),
      scope: blockScope(1),
      intent: "Middle",
      ttlSec: 300,
      runId: child,
    });
    expect(again.text).toMatch(/^run_stopped: /);
    expect((await b("get_entry", { siteId, entryId, runId: child })).text).toMatch(
      /^run_stopped: /,
    );
  });

  it("node tools take an optional claimId and the call goes through", async () => {
    const a = await connect({ actor: orchestrator, scopes: ["*"], mode: "auto", person });
    const read = await a("get_entry", { siteId, entryId, claimId: "clm_fake0001" });
    expect(read.error).toBe(false);
    expect((await a("get_entry", { siteId, entryId, claimId: "nope" })).error).toBe(true);
  });
});
