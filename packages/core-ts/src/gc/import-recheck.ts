/**
 * RFC-0059 3a (#840, found by #787's trace): an import's held bodies, checked again before its
 * first batch when the import ran long.
 *
 * `prepareImport` skips a body the target's site key holds (`head`), and the first batch's guard
 * (`gcImportFront`) only sees a body while its `deleting` row lasts, which is
 * {@link GC_QUARANTINE_MS} after the delete. A body deleted after the plan's `head` is therefore
 * caught as long as the first batch lands within the quarantine of that `head`. A Worker request
 * always does; a large `cloudhal import` or `copySite` uploading for longer may not. So once a
 * third of the quarantine has passed, the held bodies are checked again: one that is gone was
 * collected meanwhile, and the import answers `GcInProgressError` (409 `gc_in_progress`). Its rerun
 * plans again, finds the body missing and writes it. Worker-safe.
 */
import type { BlobStore } from "@cloudhal/storage";
import { GcInProgressError } from "../errors.ts";
import { nodeBodyKey } from "../node-bodies.ts";
import { GC_QUARANTINE_MS } from "./state.ts";

/** How long after the plan's `head`s an import checks its held bodies again. */
export const IMPORT_RECHECK_AFTER_MS = GC_QUARANTINE_MS / 3;

/**
 * Throws `GcInProgressError` when a body in `held` is no longer under `siteId`'s key, checked only
 * once {@link IMPORT_RECHECK_AFTER_MS} has passed since `plannedAt` (both epoch milliseconds).
 */
export async function recheckHeldBodies(
  blobs: BlobStore,
  siteId: string,
  held: readonly string[],
  at: { plannedAt: number; now: number },
): Promise<void> {
  if (held.length === 0 || at.now - at.plannedAt < IMPORT_RECHECK_AFTER_MS) return;
  for (const hash of held)
    if (!(await blobs.head(nodeBodyKey(siteId, hash)))) throw new GcInProgressError(siteId);
}
