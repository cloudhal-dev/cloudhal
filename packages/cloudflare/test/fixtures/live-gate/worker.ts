/**
 * Test-only Worker for RFC-0058 phase C's gate on workerd (#614,
 * `test/live-gate-c-workerd.test.ts`): the live fixture (`../live/worker.ts`: the real
 * `WorkspaceRoom` and `SiteLobby`, people's `/room/connect`) plus what the gate needs besides —
 * `/mcp`, the MCP server as the admin Worker mounts it, over the same rooms (`durableLiveRooms`)
 * and D1, for one agent principal; `/gate/seed`, a site at `coordination` with the gate's page;
 * and `/gate/state`, the page with its audit rows and page proposals.
 * Phase D's gate (#680, `test/live-gate-d-workerd.test.ts`): `/gate/seed-body` (a site at
 * `bodies`, stored as a later release would store it, with one article whose body is the posted
 * markdown) and `/gate/body?entry=` (the article with its audit rows and body proposals); people
 * join its room through the live fixture's `/room/connect?…&bodies=1`.
 */
import "../../../src/workerd-prelude.ts";
import { AuditLog, type Principal } from "@cloudhal/agent-runtime";
import type { ContentEntry, Page } from "@cloudhal/core-contracts";
import { LiveSettingsStore, SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { createCloudhalMcpHandler } from "@cloudhal/mcp-server/http";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { gatePageInput } from "../../../../core-ts/bench/live/phase-c/page.ts";
import { durableLiveRooms } from "../../../src/live-mcp.ts";
import live from "../live/worker.ts";

export { BuildRoom, SiteLobby, WorkspaceRoom } from "../live/worker.ts";

interface Env {
  ROOMS: DurableObjectNamespace;
  LOBBIES: DurableObjectNamespace;
  BUILD_ROOMS: DurableObjectNamespace;
  BETTER_AUTH_SECRET: string;
  DB: D1Database;
}

const OWNER = "user_gatecowner1";
/** The gate's agent: an agent key in `auto` mode, its person the site's owner. */
const AGENT: Principal = {
  actor: { kind: "agent", id: "agent_gatec00001", name: "Writer" },
  scopes: ["*"],
  mode: "auto",
  person: { id: OWNER, userId: OWNER, role: "owner", name: "Olive" },
};

const storeOf = (env: Env) => {
  const sql = new D1Driver(env.DB);
  return { sql, store: new SiteGraphStore({ sql, blobs: new MemoryBlobStore() }) };
};

async function seed(env: Env): Promise<Response> {
  const { sql, store } = storeOf(env);
  await migrate(sql, migrations);
  const site = await seedStarterSite(store, { name: "Gate", slug: `gate-${Date.now()}` });
  await new LiveSettingsStore(sql).save(site.id, "coordination", 0, OWNER);
  const dee = { kind: "human" as const, id: "user_gatecdee001", name: "Dee" };
  const { page } = await store.createPage(site, gatePageInput(site.id) as never, {
    writer: { actor: dee, via: "studio" },
  });
  return Response.json(page);
}

async function state(env: Env, id: string): Promise<Response> {
  const { sql, store } = storeOf(env);
  const page = (await store.getPage(id)) as Page;
  const audit = await sql.all(
    "SELECT seq, actor_id, tool FROM audit WHERE node_id = ? AND seq IS NOT NULL ORDER BY seq",
    [id],
  );
  const proposals = (
    await store.pageProposals.list(page.siteId, { nodeId: id, status: "all" })
  ).map((p) => ({ id: p.id, actorId: p.actor.id, patches: p.patches.length }));
  return Response.json({ page, audit, proposals });
}

/** Phase D: the gate's article (its author never joins), on a site at `bodies`. */
async function seedBody(env: Env, request: Request): Promise<Response> {
  const { markdown } = (await request.json()) as { markdown: string };
  const { sql, store } = storeOf(env);
  await migrate(sql, migrations);
  const site = await seedStarterSite(store, { name: "Gate D", slug: `gate-d-${Date.now()}` });
  // The site at `bodies`, its settings row written directly.
  await sql.run(
    "INSERT INTO live_settings (site_id, live, max_agents, rev, updated_at, updated_by) VALUES (?, 'bodies', 50, 1, ?, ?)",
    [site.id, new Date().toISOString(), OWNER],
  );
  const dee = { kind: "human" as const, id: "user_gatedauth01", name: "Dee" };
  const entry = await store.createContentEntry(
    {
      siteId: site.id,
      collection: "posts",
      slug: `gate-d-${Date.now()}`,
      locale: "en",
      status: "draft",
      title: "Gate D",
      body: { format: "markdown", value: markdown },
      fields: {},
      tags: [],
      author: dee,
    },
    { writer: { actor: dee, via: "studio" } },
  );
  return Response.json(entry);
}

async function bodyState(env: Env, id: string): Promise<Response> {
  const { sql, store } = storeOf(env);
  const entry = (await store.getContentEntry(id)) as ContentEntry;
  const audit = await sql.all(
    "SELECT seq, actor_id, tool FROM audit WHERE node_id = ? AND seq IS NOT NULL ORDER BY seq",
    [id],
  );
  const proposals = await sql.all("SELECT id, actor FROM body_proposals WHERE node_id = ?", [id]);
  return Response.json({ entry, audit, proposals });
}

function mcp(env: Env, request: Request): Promise<Response> {
  const { sql, store } = storeOf(env);
  const handler = createCloudhalMcpHandler({
    store,
    audit: new AuditLog(sql),
    live: durableLiveRooms(env.ROOMS, env.LOBBIES),
    stateKey: env.BETTER_AUTH_SECRET,
  });
  return handler.fetch(request, AGENT);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/mcp") return mcp(env, request);
    if (url.pathname === "/gate/seed" && request.method === "POST") return seed(env);
    if (url.pathname === "/gate/state") return state(env, url.searchParams.get("page") ?? "");
    if (url.pathname === "/gate/seed-body" && request.method === "POST")
      return seedBody(env, request);
    if (url.pathname === "/gate/body") return bodyState(env, url.searchParams.get("entry") ?? "");
    return (live.fetch as (r: Request, e: Env, c: ExecutionContext) => Promise<Response>)(
      request,
      env,
      ctx,
    );
  },
};
