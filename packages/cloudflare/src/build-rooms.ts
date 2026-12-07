/**
 * Build events over the page rooms (RFC-0020 §6, moved into RFC-0058 §2's `WorkspaceRoom`). A
 * write on any isolate posts its change to the page's room (`POST /build`), which sends it as a
 * `build` frame to the page's build listeners; each Build view stream is one listener, holding a
 * hibernatable WebSocket (`GET /build`), so an idle room costs nothing while Studio watches.
 *
 * `createDurableBuildHub` is `@cloudhal/api`'s `BuildHub` over those rooms, so the API's
 * server-sent events route stays the same on Node and on Cloudflare.
 *
 * `BuildRoom` (`BUILD_ROOMS`, migration v2) stays exported, as a forwarder: the release manifest
 * holds one migration per binding and cannot say `deleted_classes`, and build rooms kept no state,
 * so nothing moves. A change an isolate of the previous version posts to it reaches the page room;
 * a previous version's viewer is told 410 and its Build view reconnects to this one.
 */
import {
  type BuildChange,
  type BuildHub,
  BuildViewerLimitError,
  buildChange,
  buildFrame,
  changeOfFrame,
  pageOfChange,
} from "@cloudhal/api";
import { listenBuild, postBuildEvent } from "./live-client.ts";
import { isSiteId, type RoomRef } from "./live-protocol.ts";

export interface BuildRoomsEnv {
  /** RFC-0058: one `WorkspaceRoom` per document, `idFromName("<siteId>:<kind>:<nodeId>")`. */
  ROOMS?: DurableObjectNamespace;
  /** RFC-0058: one `SiteLobby` per site, `idFromName(siteId)`. */
  LOBBIES?: DurableObjectNamespace;
  /** RFC-0020's build rooms, kept as forwarders to `ROOMS`. */
  BUILD_ROOMS?: DurableObjectNamespace;
}

const pageRoom = (page: { siteId: string; pageId: string }): RoomRef => ({
  siteId: page.siteId,
  kind: "page",
  nodeId: page.pageId,
});

/** Posts a change to its page room as a build event. */
async function publish(rooms: DurableObjectNamespace, change: BuildChange): Promise<void> {
  const status = await postBuildEvent(rooms, pageRoom(pageOfChange(change)), {
    id: crypto.randomUUID(),
    event: buildFrame(change).event,
  });
  if (status !== 204) throw new Error(`page room answered ${status}`);
}

/** `BuildHub` over the page rooms: publish posts a build event, subscribe listens to the frames. */
export function createDurableBuildHub(
  rooms: DurableObjectNamespace,
  now: () => Date = () => new Date(),
): BuildHub {
  return {
    pageChanged: (change) => publish(rooms, buildChange({ kind: "changed", ...change }, now())),
    patchRejected: (rejection) =>
      publish(rooms, buildChange({ kind: "rejected", ...rejection }, now())),
    async subscribe(page, listener) {
      const res = await listenBuild(rooms, pageRoom(page));
      if (res.status === 429) {
        await res.body?.cancel();
        throw new BuildViewerLimitError();
      }
      const ws = res.webSocket;
      if (!ws) {
        await res.body?.cancel();
        throw new Error(`page room did not open a WebSocket (${res.status})`);
      }
      ws.accept();
      ws.addEventListener("message", (event) => {
        let change: BuildChange | undefined;
        try {
          change = changeOfFrame(JSON.parse(String(event.data)));
        } catch {
          // A malformed frame is skipped; the viewer's next snapshot puts it right.
        }
        if (change) listener(change);
      });
      return () => {
        try {
          ws.close(1000, "viewer left");
        } catch {
          // Already closed.
        }
      };
    },
  };
}

/** The `BuildRoom` forwarder (a plain class, like `WorkspaceRoom`). */
export class BuildRoom {
  readonly env: BuildRoomsEnv;

  constructor(_state: DurableObjectState, env: BuildRoomsEnv) {
    this.env = env;
  }

  async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (request.method !== "POST" || pathname !== "/publish")
      return new Response("build events moved to the page's workspace room", { status: 410 });
    const rooms = this.env.ROOMS;
    if (!rooms) return new Response("no workspace rooms bound", { status: 503 });
    let change: BuildChange;
    try {
      change = JSON.parse(await request.text()) as BuildChange;
    } catch {
      return new Response("not JSON", { status: 400 });
    }
    if (!isSiteId(change?.siteId) || (change.kind !== "changed" && change.kind !== "rejected"))
      return new Response("not a build change", { status: 400 });
    try {
      await publish(rooms, change);
    } catch {
      return new Response("the page room refused the change", { status: 502 });
    }
    return new Response(null, { status: 204 });
  }
}
