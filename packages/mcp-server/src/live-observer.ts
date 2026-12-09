/**
 * The store's `LiveObserver` (RFC-0058 §5, phase C5) over a runtime's rooms: the deployment opens
 * its store with it (`SiteGraphStoreOptions.live`), so a page or entry write that did not go
 * through the node's room (REST, an import, a field operation, an accepted proposal, an agent's
 * write below `coordination`) is told to the room.
 *
 * - **A cheap check first.** The site's `live` level comes from the isolate's memory (read at most
 *   every 10 s). `off`: nothing is asked and nothing waits. `presence`: the room is told after the
 *   commit (people there hear `changed`). `coordination`: the room is asked before the write too
 *   (`yieldTo`: it checkpoints first when the write touches its unsaved ops), and told after only
 *   when it said it is live.
 * - The store bounds both calls (2 s) and never fails a write because a room did not answer.
 */
import { type LiveObserver, LiveSettingsStore, liveAtLeast } from "@cloudhal/core-ts";
import type { SqlDriver } from "@cloudhal/storage";
import { isolateMemory, type LiveMemory, type LiveRooms } from "./live.ts";

export function liveObserver(
  rooms: LiveRooms,
  sql: SqlDriver,
  memory: LiveMemory = rooms.memory ?? isolateMemory,
): LiveObserver {
  const level = (siteId: string) =>
    memory.level(siteId, () => new LiveSettingsStore(sql).level(siteId));
  return {
    async beforeWrite(intent) {
      if (!rooms.external) return false;
      const at = await level(intent.siteId);
      if (!liveAtLeast(at, "presence")) return false;
      if (!liveAtLeast(at, "coordination") || !rooms.yieldTo) return true;
      const answer = await rooms.yieldTo(intent.siteId, intent.node, { next: intent.next });
      return answer.live;
    },
    async nodeChanged(change) {
      if (!rooms.external || !liveAtLeast(await level(change.siteId), "presence")) return [];
      const { siteId, node, rev, actor, via } = change;
      return (await rooms.external(siteId, node, { rev, actor, via })).notices;
    },
  };
}
