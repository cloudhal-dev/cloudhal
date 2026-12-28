/** Snapshot rows as Studio shows them: names, order around the live one, and folded ones (RFC-0059 §4.4). */
import type { Snapshot } from "@cloudhal/core-contracts";
import { ApiRequestError } from "./api/http.ts";

/** What people call a snapshot: its label, else its id. */
export const snapshotName = (s: Pick<Snapshot, "id" | "label">): string => s.label ?? s.id;

/** The snapshot this one was folded into, if it was; only v2 headers can say so. */
export const foldTarget = (s: Snapshot): string | undefined =>
  "squashedInto" in s ? s.squashedInto : undefined;

/**
 * Whether a snapshot comes after the live snapshot in the whole newest-first list. A page or a search
 * shows some rows only, so the live one may not be among them; off the list, every row is newer.
 */
export function olderThanLive(
  all: readonly Pick<Snapshot, "id">[] | undefined,
  liveId: string | undefined,
): (snapshot: Pick<Snapshot, "id">) => boolean {
  const live = all?.findIndex((s) => s.id === liveId) ?? -1;
  const older = new Set(live === -1 ? [] : all?.slice(live + 1).map((s) => s.id));
  return (s) => older.has(s.id);
}

/** The API refused because a snapshot was folded (409 `snapshot_squashed`). */
export const isFoldedError = (e: unknown): boolean =>
  e instanceof ApiRequestError && e.body?.error === "snapshot_squashed";

/** Where the refused snapshot went (`details.squashedInto`). */
export function foldedInto(e: unknown): string | undefined {
  if (!isFoldedError(e)) return undefined;
  const details = (e as ApiRequestError).body.details as { squashedInto?: unknown } | undefined;
  return typeof details?.squashedInto === "string" ? details.squashedInto : undefined;
}
