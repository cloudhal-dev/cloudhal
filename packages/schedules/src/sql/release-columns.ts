/**
 * How a release's `when` and pinned items are written to their columns (migration
 * `0017_schedules`). Split from `store.ts`.
 */
import type { ReleaseWhen } from "@cloudhal/core-contracts";
import type { PinnedItem } from "../release.ts";
import { canonicalInstant } from "../time.ts";

export function whenColumns(when: ReleaseWhen | undefined): {
  when_kind: string | null;
  time_zone: string | null;
  local_time: string | null;
  at: string | null;
} {
  if (!when) return { when_kind: null, time_zone: null, local_time: null, at: null };
  if (when.kind === "on-approval")
    return { when_kind: "on-approval", time_zone: null, local_time: null, at: null };
  return {
    when_kind: "at",
    time_zone: when.timeZone,
    local_time: when.localTime ?? null,
    at: canonicalInstant(when.at),
  };
}

/** `when` with its instant in the canonical stored form (what a read gives back). */
export function canonicalWhen(when: ReleaseWhen): ReleaseWhen {
  return when.kind === "at" ? { ...when, at: canonicalInstant(when.at) } : when;
}

export function itemsPayload(items: readonly PinnedItem[]): string {
  return JSON.stringify(
    items.map((p) => ({
      n: p.item.nodeId,
      o: p.item.kind,
      k: p.item.nodeKind,
      tr: p.item.kind === "set" ? p.item.target.rev : null,
      th: p.item.kind === "set" ? p.item.target.hash : null,
      br: p.item.base?.rev ?? null,
      bh: p.item.base?.hash ?? null,
      d: JSON.stringify([...p.deps]),
      b: p.blobSha ?? null,
    })),
  );
}
