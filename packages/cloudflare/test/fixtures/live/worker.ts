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
 * D4: `/outside-save` also takes an article (`{entry}`), and `/room/body` is an agent's read of
 * a live body (`readBodyRoom`).
 * #619: `?own=draft|own` signs a join with an own grant naming `?author=` (the actor by default),
 * and `/seed?terms=1` gives the article the starter's terms, so it can be published.
 * D3b: `/catalog?unconfirmed=1` makes the site's manifest unconfirmed (`CATALOG_UNCONFIRMED`, kept
 * in D1 so every isolate sees it), and `/room/clock?ms=` moves an entry room's writes' clock on
 * and ticks it (`WorkspaceRoom` here is the real room with that clock, kept in its storage).
 * E8: `/proposal` files a run's branch on the article and `/proposal/accept` accepts it past the
 * room (`accept.ts`).
 */
import "../../../src/workerd-prelude.ts";
import type { ContentEntry, LiveActor, Page } from "@cloudhal/core-contracts";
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
import {
  CATALOG_BASELINE,
  CATALOG_UNCONFIRMED,
  type CatalogSupport,
} from "@cloudhal/core-ts/surfaces";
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
import { readBodyRoom, saveRoom, writeRoom } from "../../../src/live-write-client.ts";
import { setRoomStore } from "../../../src/room-store.ts";
import { WorkspaceRoom as Room } from "../../../src/workspace-room.ts";
import { acceptBranch, fileBranch } from "./accept.ts";

export { BuildRoom } from "../../../src/build-rooms.ts";
export { SiteLobby } from "../../../src/site-lobby.ts";

const SKEW = "test:skew";

/** D3b: the real room, its writes' clock moved on by `POST /test/clock?ms=` (then a tick). */
export class WorkspaceRoom extends Room {
  protected override clock(): number {
    return Date.now() + (this.state.storage.kv.get<number>(SKEW) ?? 0);
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== "/test/clock") return super.fetch(request);
    const kv = this.state.storage.kv;
    kv.put(SKEW, (kv.get<number>(SKEW) ?? 0) + Number(url.searchParams.get("ms")));
    this.alarm();
    return new Response(null, { status: 204 });
  }
}

interface Env {
  ROOMS: DurableObjectNamespace;
  LOBBIES: DurableObjectNamespace;
  BUILD_ROOMS: DurableObjectNamespace;
  BETTER_AUTH_SECRET: string;
  DB: D1Database;
}

/** D3b: a site listed in `fixture_unconfirmed` has no confirmed manifest. */
const catalogOf = (sql: D1Driver): CatalogSupport => ({
  catalog: async (siteId) => {
    const row = await sql
      .get("SELECT 1 AS one FROM fixture_unconfirmed WHERE site_id = ?", [siteId])
      .catch(() => undefined);
    return row ? CATALOG_UNCONFIRMED : CATALOG_BASELINE;
  },
});

const storeOf = (env: Env): SiteGraphStoreOptions => {
  const sql = new D1Driver(env.DB);
  return { sql, blobs: new MemoryBlobStore(), catalog: catalogOf(sql) };
};

/** D3b: `?site=` with (`unconfirmed=1`) or without a confirmed manifest. */
async function setCatalog(env: Env, url: URL): Promise<Response> {
  const sql = new D1Driver(env.DB);
  const site = url.searchParams.get("site") ?? "";
  if (url.searchParams.get("unconfirmed") === "1")
    await sql.run("INSERT OR IGNORE INTO fixture_unconfirmed (site_id) VALUES (?)", [site]);
  else await sql.run("DELETE FROM fixture_unconfirmed WHERE site_id = ?", [site]);
  return new Response(null, { status: 204 });
}

/** D3b: moves the entry room's writes' clock on by `?ms=` and ticks it. */
function moveClock(env: Env, url: URL): Promise<Response> {
  const ref = pageRef(url);
  const room = env.ROOMS.get(env.ROOMS.idFromName(`${ref.siteId}:${ref.kind}:${ref.nodeId}`));
  return room.fetch(`https://room/test/clock?ms=${url.searchParams.get("ms") ?? "0"}`, {
    method: "POST",
  });
}
setRoomStore((env) => storeOf(env as Env));

/** The posts' one typed field (C4a's live fields): a price of at least 0.5. */
const PRICE = {
  key: "price",
  type: "number",
  labels: { en: { label: "Price" } },
  localized: false,
  minimum: 0.5,
} as const;

/** Migrates the fixture's D1 and makes a site with one article (`?terms=1`: the starter's terms). */
async function seed(env: Env, url: URL): Promise<Response> {
  const options = storeOf(env);
  await migrate(options.sql, migrations);
  await options.sql.run(
    "CREATE TABLE IF NOT EXISTS fixture_unconfirmed (site_id TEXT PRIMARY KEY)",
  );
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
  const starter = url.searchParams.get("terms")
    ? (await store.listContentEntries(site.id))[0]?.terms
    : undefined;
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
      ...(starter ? { terms: starter } : {}),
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
  const { page, entry } = (await request.json()) as { page?: Page; entry?: ContentEntry };
  const siteId = (page ?? entry)?.siteId ?? "";
  const options = storeOf(env);
  const settings = new LiveSettingsStore(options.sql);
  if ((await settings.level(siteId)) !== "coordination")
    await settings.save(siteId, "coordination", 0, "user_01HZX9OO44");
  const store = new SiteGraphStore({ ...options, ...liveStoreObserver(env, options.sql) });
  const olive = { kind: "human" as const, id: "user_01HZX9OO44", name: "Olive" };
  const writer = { actor: olive, via: "api" as const };
  try {
    // D4: an article's body saved past its room while people edit it live.
    if (entry) return Response.json(await store.updateContentEntry(entry, { writer }));
    return Response.json(await store.updatePage(page as Page, { writer }));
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
  // D3b: a recovery revision's own row.
  const recovery = await options.sql.all(
    "SELECT actor_id, reason FROM audit WHERE node_id = ? AND tool = 'live_recovery' ORDER BY id",
    [id],
  );
  return Response.json({ entry, audit, recovery });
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
  const own = url.searchParams.get("own");
  const author = { kind: "human" as const, id: url.searchParams.get("author") ?? actor.id };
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
    ...(own === "own" || own === "draft" ? { own: { level: own, author } } : {}),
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
        return seed(env, url);
      case "GET /entry":
        return stored(env, url.searchParams.get("id") ?? "");
      case "POST /catalog":
        return setCatalog(env, url);
      case "POST /room/clock":
        return moveClock(env, url);
      case "POST /room/write":
        return Response.json(
          await writeRoom(env.ROOMS, pageRef(url), (await request.json()) as RoomWriteRequest),
        );
      case "GET /room/body":
        return Response.json({ read: (await readBodyRoom(env.ROOMS, pageRef(url))) ?? null });
      case "POST /room/save":
        return Response.json(
          await saveRoom(env.ROOMS, pageRef(url), (await request.json()) as PageSaveRequest),
        );
      case "POST /seed-page":
        return seedPage(env);
      case "POST /outside-save":
        return outsideSave(env, request);
      case "POST /proposal":
        return fileBranch(storeOf(env), request);
      case "POST /proposal/accept":
        return acceptBranch(env, storeOf(env), request);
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
