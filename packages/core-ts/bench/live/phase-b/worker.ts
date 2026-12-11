/**
 * RFC-0058 B7's swarm Worker: the real `WorkspaceRoom` of `@cloudhal/cloudflare` (claims, queues,
 * work items, room-sequenced writes with group commit, landings and notices) over a D1 store, as
 * the admin Worker runs it, with routes that call the room the way the MCP server and the `/live`
 * routes do. Not product code: no auth and no policy engine; the caller names the actor, and people's
 * joins are signed here under the Worker's own `BETTER_AUTH_SECRET`. Bundled by `../build.ts`, run
 * on Miniflare (`../miniflare.ts`) and on the 2-instance workerd cluster (`../cluster.ts`),
 * CI-only; the scenario is `scenario.ts`.
 *
 * - `POST /seed?blocks=N[&bodies=1]`: migrates the store, makes a site and an article of N
 *   paragraphs, and answers `{siteId, entryId, rev, blocks: [{id, hash}]}`; `bodies=1` stores the
 *   site at `bodies` as a later release would (phase D, `../phase-d/swarm-target.ts`).
 * - `POST /coord`, `POST /write`, `POST /run`: `{entryId, siteId, request}` to the article's room
 *   (`coordRoom`, `writeRoom`, `openRoomRun`); a room that does not answer is a 503 the driver
 *   retries with the same `requestId`.
 * - `GET /connect?site&entry&actor&role[&bodies=1]`: a person's socket, signed as the `/live`
 *   routes sign it, at `coordination` (and at `bodies` with `bodies=1`: steps go through the room).
 * - `GET /entry?entry`: the article as the store has it, its audit rows carrying a room `seq`,
 *   and its body proposals.
 */
import "../../../../cloudflare/src/workerd-prelude.ts";
import type { LiveActor } from "@cloudhal/core-contracts";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { connectRoom, openRoomRun } from "../../../../cloudflare/src/live-client.ts";
import { coordRoom } from "../../../../cloudflare/src/live-coord-client.ts";
import { decodeActor, type RoomRef } from "../../../../cloudflare/src/live-protocol.ts";
import { writeRoom } from "../../../../cloudflare/src/live-write-client.ts";
import { setRoomStore } from "../../../../cloudflare/src/room-store.ts";
import { SiteGraphStore, type SiteGraphStoreOptions, seedStarterSite } from "../../../src/index.ts";
import {
  type CoordRequest,
  isLiveRole,
  JOIN_TTL_MS,
  type LiveRun,
  type RoomWriteRequest,
} from "../../../src/live/index.ts";

export { WorkspaceRoom } from "../../../../cloudflare/src/workspace-room.ts";

export interface SwarmEnv {
  ROOMS: DurableObjectNamespace;
  BETTER_AUTH_SECRET: string;
  DB?: D1Database;
  /** Tests on Node: the store's options instead of D1. */
  STORE?: SiteGraphStoreOptions;
}

const storeOf = (env: SwarmEnv): SiteGraphStoreOptions => {
  if (env.STORE) return env.STORE;
  if (!env.DB) throw new Error("the swarm Worker needs DB");
  return { sql: new D1Driver(env.DB), blobs: new MemoryBlobStore() };
};
setRoomStore((env) => storeOf(env as SwarmEnv));

const json = (value: unknown, status = 200) => Response.json(value, { status });

/** One paragraph of the seeded article. */
export const seedText = (i: number) => `Block ${i}: the quick brown fox jumps over the lazy dog.`;

async function seed(env: SwarmEnv, blocks: number, bodies: boolean): Promise<Response> {
  const options = storeOf(env);
  await migrate(options.sql, migrations);
  const store = new SiteGraphStore(options);
  const site = await seedStarterSite(store, { name: "Swarm", slug: `swarm-${Date.now()}` });
  const ada = { kind: "human" as const, id: "user_swarmowner", name: "Owner" };
  const value = `${Array.from({ length: blocks }, (_, i) => seedText(i)).join("\n\n")}\n`;
  const entry = await store.createContentEntry(
    {
      siteId: site.id,
      collection: "posts",
      slug: `swarm-${Date.now()}`,
      locale: "en",
      status: "draft",
      title: "Swarm",
      body: { format: "markdown", value },
      fields: {},
      tags: [],
      author: ada,
    },
    { writer: { actor: ada, via: "studio" } },
  );
  // `bodies` is not selectable before D7: stored as a later release would store it.
  if (bodies)
    await options.sql.run(
      "INSERT INTO live_settings (site_id, live, max_agents, rev, updated_at, updated_by) VALUES (?, 'bodies', 50, 1, ?, ?)",
      [site.id, new Date().toISOString(), ada.id],
    );
  return json({
    siteId: site.id,
    entryId: entry.id,
    rev: entry.rev,
    blocks: (entry.body.blocks ?? []).map((b) => ({ id: b.id, hash: b.hash })),
  });
}

async function stored(env: SwarmEnv, id: string): Promise<Response> {
  const options = storeOf(env);
  const entry = await new SiteGraphStore(options).getContentEntry(id);
  const audit = await options.sql.all(
    "SELECT seq, actor_id, run_id, outcome FROM audit WHERE node_id = ? AND seq IS NOT NULL ORDER BY seq",
    [id],
  );
  const proposals = await options.sql.all(
    "SELECT id, actor, status FROM body_proposals WHERE node_id = ?",
    [id],
  );
  return json({ entry, audit, proposals });
}

interface RoomCall<T> {
  siteId: string;
  entryId: string;
  request: T;
}

const refOf = (body: { siteId: string; entryId: string }): RoomRef => ({
  siteId: body.siteId,
  kind: "entry",
  nodeId: body.entryId,
});

/** A room call: its answer, or a 503 the driver retries (the same `requestId`). */
async function viaRoom<T>(run: () => Promise<T>): Promise<Response> {
  try {
    return json(await run());
  } catch (e) {
    return json({ error: "room_unavailable", message: String(e).slice(0, 300) }, 503);
  }
}

async function connect(env: SwarmEnv, url: URL): Promise<Response> {
  const actor = decodeActor(url.searchParams.get("actor")) as LiveActor;
  const role = url.searchParams.get("role");
  const ref: RoomRef = {
    siteId: url.searchParams.get("site") ?? "",
    kind: "entry",
    nodeId: url.searchParams.get("entry") ?? "",
  };
  return connectRoom(
    env.ROOMS,
    ref,
    {
      actor,
      access: "edit",
      conn: crypto.randomUUID(),
      jti: crypto.randomUUID(),
      until: Date.now() + JOIN_TTL_MS,
      coordination: true,
      ...(url.searchParams.get("bodies") === "1" ? { bodies: true } : {}),
      ...(isLiveRole(role) ? { role } : {}),
    },
    env.BETTER_AUTH_SECRET,
  );
}

export async function handle(request: Request, env: SwarmEnv): Promise<Response> {
  const url = new URL(request.url);
  switch (`${request.method} ${url.pathname}`) {
    case "GET /noop":
      return json({ ok: true });
    case "POST /seed":
      return seed(
        env,
        Number(url.searchParams.get("blocks") ?? 100),
        url.searchParams.get("bodies") === "1",
      );
    case "GET /entry":
      return stored(env, url.searchParams.get("entry") ?? "");
    case "GET /connect":
      return connect(env, url);
    case "POST /coord": {
      const body = (await request.json()) as RoomCall<CoordRequest>;
      return viaRoom(() => coordRoom(env.ROOMS, refOf(body), body.request));
    }
    case "POST /write": {
      const body = (await request.json()) as RoomCall<RoomWriteRequest>;
      return viaRoom(() => writeRoom(env.ROOMS, refOf(body), body.request));
    }
    case "POST /run": {
      const body = (await request.json()) as RoomCall<LiveRun>;
      return viaRoom(async () => ({
        status: await openRoomRun(env.ROOMS, refOf(body), body.request),
      }));
    }
    default:
      return json({ error: "not_found" }, 404);
  }
}

export default { fetch: handle };
