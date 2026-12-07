/**
 * Test-only Worker: the real `WorkspaceRoom`, `SiteLobby` and `BuildRoom`, and routes that call
 * them the way the admin Worker does (the build hub) and the way phase A5's `/live` routes will
 * (`live-client.ts`). The actor comes from the query here; A5 authenticates and signs it.
 */
import "../../../src/workerd-prelude.ts";
import type { LiveActor } from "@cloudhal/core-contracts";
import { createDurableBuildHub } from "../../../src/build-rooms.ts";
import {
  connectLobby,
  connectRoom,
  listenBuild,
  lobbyState,
  roomState,
  touchRoom,
} from "../../../src/live-client.ts";
import { decodeActor, type RoomRef, type TouchBody } from "../../../src/live-protocol.ts";

export { BuildRoom } from "../../../src/build-rooms.ts";
export { SiteLobby } from "../../../src/site-lobby.ts";
export { WorkspaceRoom } from "../../../src/workspace-room.ts";

interface Env {
  ROOMS: DurableObjectNamespace;
  LOBBIES: DurableObjectNamespace;
  BUILD_ROOMS: DurableObjectNamespace;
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
        return connectRoom(env.ROOMS, pageRef(url), { actor, access: "edit" });
      case "GET /room/build":
        return listenBuild(env.ROOMS, pageRef(url));
      case "GET /room/state":
        return Response.json(await roomState(env.ROOMS, pageRef(url)));
      case "POST /room/touch":
        return Response.json({
          ok: await touchRoom(env.ROOMS, (await request.json()) as TouchBody),
        });
      case "GET /lobby/connect":
        return connectLobby(env.LOBBIES, url.searchParams.get("site") ?? "", actor);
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
