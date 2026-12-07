/**
 * How a `WorkspaceRoom` opens the store its checkpoints write to (RFC-0058 §6a.3, phase B4a). The
 * admin Worker registers it when its entry module runs (`createAdminWorker`), so every isolate of
 * the script, the room's included, opens the store as the Worker's requests do: its D1 and blobs,
 * the theme's block types, the site Workers' catalog support. Only a function is kept (ADR-0012:
 * no binding wrapper or promise outlives a request); it builds the options from the object's
 * `env` every time. Without one, a room refuses writes (`room_store_missing`) and the MCP server's
 * call fails with the retryable `room_unavailable`.
 */
import type { SiteGraphStoreOptions } from "@cloudhal/core-ts";

export type RoomStoreFactory = (env: unknown) => SiteGraphStoreOptions | undefined;

let factory: RoomStoreFactory | undefined;

/** Registers how rooms open the store (the admin Worker; test Workers their own). */
export function setRoomStore(open: RoomStoreFactory): void {
  factory = open;
}

/** The store's options for a room, or nothing when no Worker registered them. */
export function roomStoreOf(env: unknown): SiteGraphStoreOptions | undefined {
  return factory?.(env);
}
