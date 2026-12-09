/**
 * How much of a snapshot one isolate loads (#642, #638 0.5).
 *
 * A snapshot source parses every published body on its first read, from the bundle or node by node
 * (RFC-0010). Without a bound, a large site runs a Worker isolate out of memory (128 MB on every
 * plan), and that failure says nothing about why. With one, the read stops before the shard or
 * body that would pass it, and the error names the snapshot and the budget.
 *
 * Bodies are lazy-loaded in a later phase (#646); until then this only turns an out-of-memory crash
 * into an error the owner can read in the Worker's logs.
 */
import { BundleBudgetError } from "@cloudhal/core-ts";

export interface LoadBudget {
  /** Stored JSON bytes of the bodies read, across the bundle or node-by-node read. */
  readonly maxBytes: number;
  /** Nodes in the snapshot. */
  readonly maxNodes: number;
}

/**
 * The Site Worker's budget. JSON parses to roughly its own size again in heap (measured with the
 * bundle: about 1.15×), so 64 MB of bodies leaves room in 128 MB for the render. RFC-0045's purge
 * read uses 32 MB because it runs beside a publish; a site load is the whole job of a cold isolate.
 */
export const SITE_WORKER_LOAD_BUDGET: LoadBudget = {
  maxBytes: 64 * 1024 * 1024,
  maxNodes: 50_000,
};

/** A snapshot is larger than the source's `LoadBudget`. */
export class SnapshotTooLargeError extends Error {
  override readonly name = "SnapshotTooLargeError";
}

/** `BundleBudgetError` from core-ts as a `SnapshotTooLargeError` that says what to do. */
export function tooLarge(error: unknown, snapshotId: string, budget: LoadBudget): unknown {
  if (!(error instanceof BundleBudgetError)) return error;
  const mb = Math.round(budget.maxBytes / (1024 * 1024));
  return new SnapshotTooLargeError(
    `snapshot ${snapshotId} is too large to load in one isolate (${error.message}; the budget is ${mb} MB of bodies and ${budget.maxNodes} nodes). Pages, entries and assets are loaded whole on a cold start; trim large bodies or split the site until lazy loading lands.`,
  );
}
