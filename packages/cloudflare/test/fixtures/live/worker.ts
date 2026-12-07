/**
 * Test-only Worker: the real `WorkspaceRoom`, `SiteLobby` and `BuildRoom`, and routes that call
 * them the way the admin Worker does (the build hub) and the way phase A5's `/live` routes do
 * (`live-client.ts`, `live-hub.ts`). The actor comes from the query here, signed under the
 * harness's generated `BETTER_AUTH_SECRET` (`?forge=1` signs it under another key instead).
 */
import "../../../src/workerd-prelude.ts";
import type { LiveActor } from "@cloudhal/core-contracts";
import { type CoordRequest, isLiveRole, JOIN_TTL_MS } from "@cloudhal/core-ts/live";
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
import {
  decodeActor,
  type RoomRef,
  type SignedJoin,
  type TouchBody,
} from "../../../src/live-protocol.ts";

export { BuildRoom } from "../../../src/build-rooms.ts";
export { SiteLobby } from "../../../src/site-lobby.ts";
export { WorkspaceRoom } from "../../../src/workspace-room.ts";

interface Env {
  ROOMS: DurableObjectNamespace;
  LOBBIES: DurableObjectNamespace;
  BUILD_ROOMS: DurableObjectNamespace;
  BETTER_AUTH_SECRET: string;
}

/** `?role=editor` and `?coord=1`: a phase B join (the person's role, the site at coordination). */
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

const pageRef = (url: URL): RoomRef => ({
  siteId: url.searchParams.get("site") ?? "",
  kind: "page",
  nodeId: url.searchParams.get("page") ?? "",
});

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
