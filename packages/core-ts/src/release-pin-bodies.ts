/**
 * RFC-0008 §6.1 step 4: a release's target bodies are written when it is pinned, so the run reads
 * none. Split from `releases.ts`.
 *
 * Since RFC-0059 3a-B2 (#766) they go under the site key (`nodes/<siteId>/<hash>.json`), and the
 * existence check looks there only: a target held only under the old global key is written again.
 * The cap stays `head`-gated: a body the site key already holds costs one `head` and no write;
 * every write counts, and past `max` writes the call is refused (`too_many_items`, Workers Free's
 * subrequests), so the caller adds the rest with `addItems`. A pinned target is the working copy's
 * version, a root of the sweep's body step, so nothing collects it while it is pinned.
 */
import { type NodeVersion, type PinnedItem, ScheduleError } from "@cloudhal/schedules";
import type { BlobStore, SqlStatement } from "@cloudhal/storage";
import type { CachePurgePlan } from "./cache-purge.ts";
import { gcGuard } from "./gc/guard.ts";
import { nodeBodyKey } from "./node-bodies.ts";

export interface PinnedBodiesInput {
  readonly blobs: BlobStore;
  readonly siteId: string;
  readonly pinned: readonly PinnedItem[];
  /** Writes one call may make. */
  readonly max: number;
  /** A target's body text (the working copy's row). */
  readonly bodyOf: (ref: NodeVersion) => Promise<string>;
}

/** What pinning a release's nodes gives its insert. */
export interface Pinned {
  readonly items: PinnedItem[];
  readonly added: string[];
  readonly missing: string[];
  readonly purgePlan: CachePurgePlan;
  readonly guard: SqlStatement[];
}

/** Writes the `set` targets' bodies the site key lacks; the number written. */
export async function writePinnedBodies(input: PinnedBodiesInput): Promise<number> {
  const { blobs, siteId, max } = input;
  let written = 0;
  for (const p of input.pinned) {
    if (p.item.kind !== "set") continue;
    const key = nodeBodyKey(siteId, p.item.target.hash);
    if (await blobs.head(key)) continue;
    if (++written > max)
      throw new ScheduleError(
        "too_many_items",
        `at most ${max} new versions per call: add the rest with addItems`,
      );
    const ref: NodeVersion = { id: p.item.nodeId, kind: p.item.nodeKind, ...p.item.target };
    await blobs.put(key, new TextEncoder().encode(await input.bodyOf(ref)), {
      contentType: "application/json",
    });
  }
  return written;
}

/**
 * The sweep's writer guard over a release's pinned `set` targets (RFC-0059 3a, #815), run in the
 * `release_items` insert's own batch. Pinning writes or finds each target's site-keyed body before
 * the insert; were the node edited in between, the sweep could re-check that body (no longer the
 * working copy's, not yet a release item's) and delete it. The guard rolls the insert back when a
 * pinned body is `deleting`, or was within the quarantine before `startedAt` (when the pin began),
 * so a release never names a deleted body; a deleting UPDATE that comes after the insert re-checks
 * and finds the item live.
 */
export function pinGuard(siteId: string, items: readonly PinnedItem[], startedAt: Date) {
  return gcGuard(
    siteId,
    items.flatMap((p) => (p.item.kind === "set" ? [p.item.target.hash] : [])),
    startedAt,
  );
}
