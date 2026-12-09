/**
 * Test-only Worker: the real `WorkspaceRoom`, `SiteLobby` and `BuildRoom`, and routes that call
 * them the way the admin Worker does (the build hub) and the way phase A5's `/live` routes do
 * (`live-client.ts`, `live-hub.ts`). The actor comes from the query here, signed under the
 * harness's generated `BETTER_AUTH_SECRET` (`?forge=1` signs it under another key instead).
 * Phase B4a: the rooms' store is the fixture's D1, registered as the admin Worker registers its
 * own (`setRoomStore`); `/seed` migrates it and makes an article, `/room/write` sends a write.
 * B5: `/room/listen` is an agent's listen as the MCP server opens it (`listenRoom`), as NDJSON.
 * C4a: the seeded site's posts have one typed field, `price` (at least 0.5).
 * C4b: `/seed-page` makes a page of two surfaces (`/page` reads it back with its audit rows),
 * `/room/write?page=` sends an agent's `patch_draft`, `/room/save` a person's whole-page save, and
 * `?forms=1` signs a join with `forms:write`.
 * D3: `?bodies=1` signs a join at `bodies`, so an entry's body goes through its room.
 * C5: `/outside-save` saves a page past its room (as an API key's `PUT` does) through a store
 * opened with the admin Worker's observer (`liveStoreObserver`), the site at `coordination`.
 */
import "../../../src/workerd-prelude.ts";
import type { LiveActor, Page } from "@cloudhal/core-contracts";
import {
  LiveSettingsStore,
  SiteGraphStore,
  type SiteGraphStoreOptions,
  seedStarterSite,
} from "@cloudhal/core-ts";
import {
  type CoordRequest,
  isLiveRole,
  JOIN_TTL_MS,
  type RoomWriteRequest,
} from "@cloudhal/core-ts/live";
import type { PageSaveRequest } from "@cloudhal/mcp-server/tools";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { createDurableBuildHub } from "../../../src/build-rooms.ts";
import {
  connectLobby,
  connectRoom,
  listenBuild,
  lobbyState,
  roomState,
  touchRoom,
} from "../../../src/live-client.ts";
import { coordRoom } from "../../../src/live-coord-client.ts";
import { durableLiveHub } from "../../../src/live-hub.ts";
import { listenRoom } from "../../../src/live-listen-client.ts";
import { liveStoreObserver } from "../../../src/live-mcp.ts";
import {
  decodeActor,
  type RoomRef,
  type SignedJoin,
  type TouchBody,
} from "../../../src/live-protocol.ts";
import { saveRoom, writeRoom } from "../../../src/live-write-client.ts";
import { setRoomStore } from "../../../src/room-store.ts";

export { BuildRoom } from "../../../src/build-rooms.ts";
export { SiteLobby } from "../../../src/site-lobby.ts";
export { WorkspaceRoom } from "../../../src/workspace-room.ts";

interface Env {
  ROOMS: DurableObjectNamespace;
  LOBBIES: DurableObjectNamespace;
  BUILD_ROOMS: DurableObjectNamespace;
  BETTER_AUTH_SECRET: string;
  DB: D1Database;
}

const storeOf = (env: Env): SiteGraphStoreOptions => ({
  sql: new D1Driver(env.DB),
  blobs: new MemoryBlobStore(),
});
setRoomStore((env) => storeOf(env as Env));

/** The posts' one typed field (C4a's live fields): a price of at least 0.5. */
const PRICE = {
  key: "price",
  type: "number",
  labels: { en: { label: "Price" } },
  localized: false,
  minimum: 0.5,
} as const;

/** Migrates the fixture's D1 and makes a site with one article. */
async function seed(env: Env): Promise<Response> {
  const options = storeOf(env);
  await migrate(options.sql, migrations);
  const store = new SiteGraphStore(options);
  const seeded = await seedStarterSite(store, { name: "Live", slug: `live-${Date.now()}` });
  const site = await store.updateSite({
    ...seeded,
    collections: {
      ...seeded.collections,
      posts: { ...seeded.collections?.posts, fields: [PRICE] },
    },
  });
  const ada = { kind: "human" as const, id: "user_01HZX9AA11", name: "Ada" };
  const entry = await store.createContentEntry(
    {
      siteId: site.id,
      collection: "posts",
      slug: "room-writes",
      locale: "en",
      status: "draft",
      title: "Room writes",
      body: { format: "markdown", value: "One.\n\nTwo.\n" },
      fields: {},
      tags: [],
      author: ada,
    },
    { writer: { actor: ada, via: "studio" } },
  );
  return Response.json(entry);
}

/** C4b: a site with a page of two surfaces (headings `h0`… under a root stack each). */
async function seedPage(env: Env): Promise<Response> {
  const options = storeOf(env);
  await migrate(options.sql, migrations);
  const store = new SiteGraphStore(options);
  const site = await seedStarterSite(store, { name: "Pages", slug: `pages-${Date.now()}` });
  const stack = (id: string, texts: string[]) => ({
    id,
    kind: "surface" as const,
    catalog: "blog@1",
    components: [
      { id: "root", component: "Stack", children: texts.map((_, i) => `h${i}`) },
      ...texts.map((text, i) => ({ id: `h${i}`, component: "Heading", props: { text, level: 2 } })),
    ],
  });
  const dee = { kind: "human" as const, id: "user_01HZX9DD99", name: "Dee" };
  const { page } = await store.createPage(
    site,
    {
      siteId: site.id,
      path: "/live",
      title: "Live",
      locale: "en",
      status: "draft",
      sections: [stack("sec_wkpagea001", ["A0", "A1", "A2"]), stack("sec_wkpageb001", ["B0"])],
    } as never,
    { writer: { actor: dee, via: "studio" } },
  );
  return Response.json(page);
}

/** The page as the store has it, with its audit rows that carry a room `seq`. */
async function storedPage(env: Env, id: string): Promise<Response> {
  const options = storeOf(env);
  const page = await new SiteGraphStore(options).getPage(id);
  const audit = await options.sql.all(
    "SELECT seq, actor_id, tool, channel FROM audit WHERE node_id = ? AND seq IS NOT NULL ORDER BY id",
    [id],
  );
  return Response.json({ page, audit });
}

/** C5: a whole-page save that bypasses the page's room; the room hears of it after the commit. */
async function outsideSave(env: Env, request: Request): Promise<Response> {
  const { page } = (await request.json()) as { page: Page };
  const options = storeOf(env);
  const settings = new LiveSettingsStore(options.sql);
  if ((await settings.level(page.siteId)) !== "coordination")
    await settings.save(page.siteId, "coordination", 0, "user_01HZX9OO44");
  const store = new SiteGraphStore({ ...options, ...liveStoreObserver(env, options.sql) });
  const olive = { kind: "human" as const, id: "user_01HZX9OO44", name: "Olive" };
  try {
    return Response.json(await store.updatePage(page, { writer: { actor: olive, via: "api" } }));
  } catch (error) {
    return Response.json({ error: String(error) }, { status: 409 });
  }
}

/** The article as the store has it, with its audit rows that carry a room `seq`. */
async function stored(env: Env, id: string): Promise<Response> {
  const options = storeOf(env);
  const entry = await new SiteGraphStore(options).getContentEntry(id);
  const audit = await options.sql.all(
    "SELECT seq, actor_id, outcome FROM audit WHERE node_id = ? AND seq IS NOT NULL ORDER BY id",
    [id],
  );
  return Response.json({ entry, audit });
}

/**
 * `?role=editor` and `?coord=1`: a phase B join (the person's role, the site at coordination);
 * `?bodies=1`: the site at `bodies` (D3), set on the join below the API.
 */
const join = (
  actor: LiveActor,
  url: URL,
): SignedJoin & Required<Pick<SignedJoin, "conn" | "jti" | "until">> => {
  const role = url.searchParams.get("role");
  return {
    actor,
    access: "edit",
    conn: url.searchParams.get("conn") ?? crypto.randomUUID(),
    jti: url.searchParams.get("jti") ?? crypto.randomUUID(),
    until: Date.now() + JOIN_TTL_MS,
    ...(url.searchParams.get("coord") ? { coordination: true } : {}),
    ...(url.searchParams.get("forms") ? { formsWrite: true } : {}),
    ...(url.searchParams.get("bodies") ? { bodies: true } : {}),
    ...(isLiveRole(role) ? { role } : {}),
  };
};

/** The secret to sign with: the deployment's, or (`?forge=1`) one the objects do not know. */
const secretOf = (env: Env, url: URL): string =>
  url.searchParams.get("forge") ? "f".repeat(64) : env.BETTER_AUTH_SECRET;

/** The fallback's stream (`durableLiveHub`) as NDJSON: `{conn}` first, then one line per frame. */
async function hubStream(env: Env, url: URL, actor: LiveActor): Promise<Response> {
  const stream = await durableLiveHub(env).stream(pageRef(url), join(actor, url));
  if (stream instanceof Response) return stream;
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  const line = (text: string) =>
    writer.write(new TextEncoder().encode(`${text}\n`)).catch(() => {});
  void line(JSON.stringify({ conn: stream.conn }));
  stream.onText((text) => {
    if (text !== "pong") void line(text);
  });
  stream.onClose(() => void writer.close().catch(() => {}));
  writer.closed.finally(() => stream.close()).catch(() => {});
  return new Response(readable, { headers: { "content-type": "application/x-ndjson" } });
}

/** The page's room, or (`?entry=`) an article's. */
const pageRef = (url: URL): RoomRef => {
  const entry = url.searchParams.get("entry");
  return {
    siteId: url.searchParams.get("site") ?? "",
    kind: entry ? "entry" : "page",
    nodeId: entry ?? url.searchParams.get("page") ?? "",
  };
};

/** B5: an agent's listen on the page's room (`?scopes=` JSON), one NDJSON line per frame. */
async function listenStream(env: Env, url: URL, actor: LiveActor): Promise<Response> {
  const ref = pageRef(url);
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  const line = (value: unknown) =>
    writer.write(new TextEncoder().encode(`${JSON.stringify(value)}\n`)).catch(() => {});
  const opened = await listenRoom(env.ROOMS, env.BETTER_AUTH_SECRET, {
    siteId: ref.siteId,
    node: { kind: "page", id: ref.nodeId },
    request: {
      listenerId: url.searchParams.get("conn") ?? `lsn-${crypto.randomUUID().slice(0, 8)}`,
      actor,
      scopes: JSON.parse(url.searchParams.get("scopes") ?? "[]"),
      sink: {
        frames: (frames) => {
          for (const frame of frames) void line(frame);
        },
        end: (reason) => {
          void line({ end: reason });
          void writer.close().catch(() => {});
        },
      },
    },
  });
  if (opened.status === "full") return Response.json({ error: "listen_full" }, { status: 429 });
  writer.closed.finally(() => opened.close()).catch(() => {});
  return new Response(readable, { headers: { "content-type": "application/x-ndjson" } });
}

/** A Build view stream as NDJSON: one line per change the hub hears. */
async function hubEvents(env: Env, url: URL): Promise<Response> {
  const ref = pageRef(url);
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  const line = (value: unknown) =>
    writer.write(new TextEncoder().encode(`${JSON.stringify(value)}\n`)).catch(() => {});
  const off = await createDurableBuildHub(env.ROOMS).subscribe(
    { siteId: ref.siteId, pageId: ref.nodeId },
    (change) => void line(change),
  );
  void line({ ready: true });
  writer.closed.finally(off).catch(() => {});
  return new Response(readable, { headers: { "content-type": "application/x-ndjson" } });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const actor = decodeActor(url.searchParams.get("actor")) as LiveActor;
    switch (`${request.method} ${url.pathname}`) {
      case "GET /room/connect":
        return connectRoom(env.ROOMS, pageRef(url), join(actor, url), secretOf(env, url));
      case "GET /hub/stream":
        return hubStream(env, url, actor);
      case "GET /room/listen":
        return listenStream(env, url, actor);
      case "POST /hub/frame":
        return durableLiveHub(env).frame(
          pageRef(url),
          { actor, access: "edit", conn: url.searchParams.get("conn") ?? "" },
          await request.text(),
        );
      case "GET /room/build":
        return listenBuild(env.ROOMS, pageRef(url));
      case "GET /room/state":
        return Response.json(await roomState(env.ROOMS, pageRef(url)));
      case "POST /room/touch":
        return Response.json({
          ok: await touchRoom(env.ROOMS, (await request.json()) as TouchBody),
        });
      case "POST /seed":
        return seed(env);
      case "GET /entry":
        return stored(env, url.searchParams.get("id") ?? "");
      case "POST /room/write":
        return Response.json(
          await writeRoom(env.ROOMS, pageRef(url), (await request.json()) as RoomWriteRequest),
        );
      case "POST /room/save":
        return Response.json(
          await saveRoom(env.ROOMS, pageRef(url), (await request.json()) as PageSaveRequest),
        );
      case "POST /seed-page":
        return seedPage(env);
      case "POST /outside-save":
        return outsideSave(env, request);
      case "GET /page":
        return storedPage(env, url.searchParams.get("id") ?? "");
      case "POST /room/coord":
        return Response.json(
          await coordRoom(env.ROOMS, pageRef(url), (await request.json()) as CoordRequest),
        );
      case "GET /lobby/connect":
        return connectLobby(
          env.LOBBIES,
          url.searchParams.get("site") ?? "",
          join(actor, url),
          secretOf(env, url),
        );
      case "GET /lobby/state":
        return Response.json(await lobbyState(env.LOBBIES, url.searchParams.get("site") ?? ""));
      case "GET /hub/events":
        return hubEvents(env, url);
      case "POST /hub/changed": {
        const body = (await request.json()) as Parameters<
          ReturnType<typeof createDurableBuildHub>["pageChanged"]
        >[0];
        await createDurableBuildHub(env.ROOMS).pageChanged(body);
        return new Response(null, { status: 204 });
      }
      case "POST /legacy/publish": {
        const text = await request.text();
        const pageId = url.searchParams.get("page") ?? "";
        return env.BUILD_ROOMS.get(env.BUILD_ROOMS.idFromName(pageId)).fetch(
          "https://build-room/publish",
          { method: "POST", body: text },
        );
      }
      default:
        return new Response("not found", { status: 404 });
    }
  },
};
