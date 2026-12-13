/**
 * RFC-0058 B4b over REST: a person's save inside an agent's claim preempts it, `live.maxAgents` is
 * the Owner's, the person behind a run accepts its proposals like any other, and (§6) is not the
 * one to approve a publish request that carries the run's work. Of two decisions on a page proposal
 * at once, the second is 409 `proposal_decided` (#626).
 */
import {
  ApprovalStore,
  AuditLog,
  type OwnershipResolver,
  type Principal,
  roleScopes,
} from "@cloudhal/agent-runtime";
import type { ContentEntry, LiveActor, Page } from "@cloudhal/core-contracts";
import { LiveSettingsStore, SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { createApi } from "../src/app.ts";
import type { ApiDeps } from "../src/context.ts";
import { MemoryLiveRooms } from "../src/live/memory-rooms.ts";

type Json = Record<string, unknown>;

const person = (
  id: string,
  name: string,
  role: "owner" | "administrator" | "editor",
): Principal => ({
  actor: { kind: "human", id, name },
  scopes: roleScopes(role),
  person: { id, userId: id, role, name },
  // A session's start: approving one's own agent's request needs a recent one (RFC-0060 §8).
  signedInAt: new Date().toISOString(),
});
const OLIVE = "user_01HZX9OO11";
const ADA = "user_01HZX9AA11";
const KEY = "agent_adaskey001";
const PEOPLE: Record<string, Principal> = {
  olive: person(OLIVE, "Olive", "owner"),
  ada: person(ADA, "Ada", "editor"),
  ivy: person("user_01HZX9II33", "Ivy", "administrator"),
};
/** Ada's key is hers: the run it starts is hers. */
const ownership: OwnershipResolver = {
  async personOf(actor) {
    if (actor.kind === "human") return actor.id;
    return actor.id === KEY ? ADA : undefined;
  },
};
const agent: LiveActor = {
  kind: "agent",
  id: KEY,
  name: "Ada's key",
  color: "#8a3ffc",
  principal: { kind: "human", id: ADA, name: "Ada" },
  mode: "edits",
  client: "mcp Claude",
};

async function world() {
  const sql = new BetterSqlite3Driver(new Database(":memory:"));
  await migrate(sql, migrations);
  const store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
  await store.init();
  const siteId = (await seedStarterSite(store, { name: "A", slug: "a" })).id;
  const olive = { kind: "human" as const, id: OLIVE, name: "Olive" };
  const entry = await store.createContentEntry(
    {
      siteId,
      collection: "posts",
      slug: "claimed",
      locale: "en",
      status: "draft",
      title: "Claimed",
      body: { format: "markdown", value: "One.\n\nTwo.\n\nThree.\n" },
      fields: {},
      tags: [],
      author: olive,
    },
    { writer: { actor: olive, via: "studio" } },
  );
  const live = new MemoryLiveRooms({ store: { sql, blobs: new MemoryBlobStore() } });
  const approvals = new ApprovalStore(sql);
  const app = createApi({
    store,
    live: live.mcp,
    mcp: { stateKey: "live-landings-state-key-0123456789abcdef", approvals },
    staff: { ownership } as unknown as NonNullable<ApiDeps["staff"]>,
    resolvePrincipal: async (c) => PEOPLE[c.req.header("x-test-user") ?? ""],
  });
  const call = async (method: string, path: string, user: string, json?: unknown) => {
    const res = await app.request(`http://studio.test${path}`, {
      method,
      headers: {
        "x-test-user": user,
        ...(json !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
    });
    const raw = await res.text();
    return { status: res.status, body: (raw ? JSON.parse(raw) : {}) as Json };
  };
  /** Ada's key asks to publish the site's current state. */
  const askPublish = (argsHash: string) =>
    approvals.request({
      siteId,
      tool: "publish",
      argsHash,
      input: { siteId },
      actor: { kind: "agent", id: KEY, name: "Ada's key" },
      prompt: "Publish?",
      stateHash: "s",
    });
  return { sql, store, siteId, entry, live, call, askPublish };
}

describe("live landings over REST (B4b)", () => {
  it("ends an agent's claim over the blocks a person's save changed, and tells the agent", async () => {
    const { sql, siteId, entry, live, call } = await world();
    await new LiveSettingsStore(sql).save(siteId, "coordination", 0, OLIVE);
    const node = { kind: "entry" as const, id: entry.id };
    const [first, second] = entry.body.blocks ?? [];
    const coord = live.mcp.coord;
    if (!coord) throw new Error("no coordination");
    const at = (block?: string) => ({ siteId, node, field: "body", block: block as string });
    const claimed = await coord(siteId, node, {
      actor: agent,
      op: "claim",
      scope: [at(first?.id), at(second?.id)],
      intent: "Tone pass",
      mode: "soft",
      ttlSec: 300,
    });
    expect(claimed).toMatchObject({ status: "granted" });
    const saved = await call("PATCH", `/api/sites/${siteId}/entries/${entry.id}/body`, "olive", {
      rev: entry.rev,
      ops: [{ op: "replace", block: first?.id, markdown: "Uno." }],
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const view = await coord(siteId, node, { actor: agent, op: "view" });
    expect(view.notices).toContainEqual(
      expect.objectContaining({ code: "preempted", blocks: [first?.id] }),
    );
    if (view.status !== "view") throw new Error("no view");
    expect(view.claims[0]?.claim.scope).toEqual([at(second?.id)]);
  });

  it("leaves maxAgents to the Owner", async () => {
    const { sql, siteId, call } = await world();
    const base = `/api/sites/${siteId}/live/settings`;
    expect((await call("GET", base, "olive")).body.settings).toMatchObject({ maxAgents: 50 });
    const set = await call("PUT", base, "olive", { live: "coordination", rev: 0, maxAgents: 8 });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect(set.body.settings).toMatchObject({ live: "coordination", maxAgents: 8, rev: 1 });
    expect(
      (await call("PUT", base, "olive", { live: "presence", rev: 1, maxAgents: 0 })).status,
    ).toBe(400);
    // An administrator may change the level, and send the value back unchanged, but not change it.
    const editor = await call("PUT", base, "ivy", { live: "presence", rev: 1, maxAgents: 9 });
    expect(editor.status).toBe(403);
    expect(editor.body.error).toBe("owner_only");
    const same = await call("PUT", base, "ivy", { live: "presence", rev: 1, maxAgents: 8 });
    expect(same.status, JSON.stringify(same.body)).toBe(200);
    expect(await new LiveSettingsStore(sql).settings(siteId)).toMatchObject({
      maxAgents: 8,
      rev: 2,
    });
  });

  it("lets the run's own person accept its proposal, but not approve its publish alone", async () => {
    const { store, siteId, entry, call, askPublish } = await world();
    const decide = (id: string, user: string, how = "approve") =>
      call("POST", `/api/sites/${siteId}/approvals/${id}/${how}`, user, {});
    // Before any run's work: the key's creator approves their agent's publish, as before.
    const plain = await askPublish("before");
    const before = await decide(plain.id, "ada");
    expect(before.status, JSON.stringify(before.body)).toBe(200);

    // Ada edits with her own agent; its write became a proposal while she was present. She accepts.
    const block = (entry.body.blocks ?? [])[1];
    const proposal = await store.proposals.land({
      siteId,
      nodeId: entry.id,
      ops: [{ op: "replace", block: block?.id as string, markdown: "Dos." }],
      actor: { kind: "agent", id: KEY, name: "Ada's key" },
      runId: "run_01J0GH78JK",
      landing: "run_branch",
    });
    const accepted = await call(
      "POST",
      `/api/sites/${siteId}/proposals/${proposal.id}/accept`,
      "ada",
      {},
    );
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    expect(((await store.getContentEntry(entry.id)) as ContentEntry).body.value).toBe(
      "One.\n\nDos.\n\nThree.\n",
    );

    // Publishing it: Ada started the run, so another person approves (she may still deny).
    const request = await askPublish("after");
    const own = await decide(request.id, "ada");
    expect(own.status).toBe(403);
    expect(own.body).toMatchObject({ error: "cannot_decide", details: { code: "own_run" } });
    const listed = await call("GET", `/api/sites/${siteId}/approvals?status=pending`, "ada");
    const item = (
      listed.body.items as { id: string; canDecide?: boolean; cannotDecide?: string }[]
    ).find((a) => a.id === request.id);
    expect(item?.canDecide).toBe(false);
    expect(item?.cannotDecide).toBe("own_run");
    const other = await decide(request.id, "olive");
    expect(other.status, JSON.stringify(other.body)).toBe(200);
    const denied = await decide((await askPublish("deny")).id, "ada", "deny");
    expect(denied.status, JSON.stringify(denied.body)).toBe(200);
  });

  it("lists, previews and decides page proposals per component, and keeps own_run for them", async () => {
    const { store, siteId, call, askPublish } = await world();
    const home = (await store.listPages(siteId)).find((p) => p.path === "/") as Page;
    const base = `/api/sites/${siteId}/page-proposals`;
    const filed = (ops: { op: "replace"; path: string; value: unknown }[]) =>
      store.pageProposals.land({
        siteId,
        nodeId: home.id,
        ops,
        actor: { kind: "agent", id: KEY, name: "Ada's key" },
        runId: "run_01J0GH78JK",
        landing: "run_branch",
      });
    await filed([{ op: "replace", path: "/sections/0/heading", value: "Proposed" }]);
    const branch = await filed([{ op: "replace", path: "/sections/1/limit", value: 3 }]);
    const [hero, posts] = home.sections.map((s) => `s:${s.id}`);

    const listed = await call("GET", `${base}?nodeId=${home.id}`, "ivy");
    expect(listed.status, JSON.stringify(listed.body)).toBe(200);
    const [item] = listed.body.items as {
      proposal: { id: string };
      components: { id: string }[];
    }[];
    expect(item?.proposal.id).toBe(branch.id);
    expect(item?.components.map((x) => x.id)).toEqual([hero, posts]);
    const got = await call("GET", `${base}/${branch.id}`, "ivy");
    expect(got.body).toMatchObject({ proposal: { id: branch.id, landing: "run_branch" } });
    const preview = await call("POST", `${base}/${branch.id}/preview`, "ivy", {
      components: [posts],
    });
    expect(preview.body).toMatchObject({ applied: [posts], stale: [] });
    expect((preview.body.page as Page).sections[1]).toMatchObject({ limit: 3 });
    expect(
      (await call("POST", `${base}/${branch.id}/preview`, "ivy", { components: ["s:nope"] }))
        .status,
    ).toBe(400);

    // Ada, whose key's run filed it, accepts one component.
    const accepted = await call("POST", `${base}/${branch.id}/accept`, "ada", {
      components: [posts],
    });
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    expect(accepted.body.proposal).toMatchObject({ status: "partial", accepted: [posts] });
    const page = (await store.getPage(home.id)) as Page;
    expect(page.sections[1]).toMatchObject({ limit: 3 });
    expect(page.sections[0]).toEqual(home.sections[0]);
    expect((await call("POST", `${base}/${branch.id}/accept`, "ada", {})).status).toBe(409);

    // Publishing it: Ada started the run, so another person approves.
    const request = await askPublish("page");
    const own = await call(
      "POST",
      `/api/sites/${siteId}/approvals/${request.id}/approve`,
      "ada",
      {},
    );
    expect(own.status).toBe(403);
    expect(own.body).toMatchObject({ details: { code: "own_run" } });

    // The run's next write opens a new branch; a person rejects it.
    const next = await filed([{ op: "replace", path: "/sections/0/heading", value: "Again" }]);
    expect(next.id).not.toBe(branch.id);
    const rejected = await call("POST", `${base}/${next.id}/reject`, "ivy", {});
    expect(rejected.status, JSON.stringify(rejected.body)).toBe(200);
    expect(rejected.body.proposal).toMatchObject({ status: "rejected" });
    expect((await call("GET", base, "ivy")).body.items).toEqual([]);
    expect((await call("GET", `${base}?status=bogus`, "ivy")).status).toBe(400);
  });

  it("answers the second of two decisions at once 409 proposal_decided (#626)", async () => {
    const { store, siteId, call } = await world();
    const home = (await store.listPages(siteId)).find((p) => p.path === "/") as Page;
    const base = `/api/sites/${siteId}/page-proposals`;
    const filed = (value: string) =>
      store.pageProposals.land({
        siteId,
        nodeId: home.id,
        ops: [{ op: "replace", path: "/sections/0/heading", value }],
        actor: { kind: "agent", id: KEY, name: "Ada's key" },
        landing: "proposal",
      });
    // Two people accept the same proposal at once: one applies, the other is told.
    const p = await filed("Proposed");
    const both = await Promise.all([
      call("POST", `${base}/${p.id}/accept`, "ivy", {}),
      call("POST", `${base}/${p.id}/accept`, "olive", {}),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(both.find((r) => r.status === 409)?.body).toMatchObject({ error: "proposal_decided" });
    const once = (await store.getPage(home.id)) as Page;
    expect(once.rev).toBe(home.rev + 1);
    expect(once.sections[0]).toMatchObject({ heading: "Proposed" });
    // An accept racing a reject: whichever lost writes nothing.
    const q = await filed("Again");
    const raced = await Promise.all([
      call("POST", `${base}/${q.id}/accept`, "ivy", {}),
      call("POST", `${base}/${q.id}/reject`, "olive", {}),
    ]);
    expect(raced.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(raced.find((r) => r.status === 409)?.body).toMatchObject({ error: "proposal_decided" });
    const status = (await store.pageProposals.get(q.id))?.status;
    expect((await store.getPage(home.id))?.rev).toBe(once.rev + (status === "accepted" ? 1 : 0));
    // A decision on a decided proposal is the same answer.
    const late = await call("POST", `${base}/${q.id}/reject`, "ivy", {});
    expect(late).toMatchObject({ status: 409, body: { error: "proposal_decided" } });
  });

  it("counts a run's writes from the audit rows", async () => {
    const { sql, siteId, entry, call, askPublish } = await world();
    await new AuditLog(sql).record({
      at: new Date().toISOString(),
      actor: { kind: "agent", id: KEY, name: "Ada's key" },
      siteId,
      tool: "edit_body",
      decision: "allow",
      outcome: "ok",
      node: { kind: "entry", id: entry.id },
      runId: "run_01J0GH78JK",
      channel: "mcp",
    });
    const request = await askPublish("audit");
    const own = await call(
      "POST",
      `/api/sites/${siteId}/approvals/${request.id}/approve`,
      "ada",
      {},
    );
    expect(own.status).toBe(403);
    expect(own.body).toMatchObject({ details: { code: "own_run" } });
  });
});
