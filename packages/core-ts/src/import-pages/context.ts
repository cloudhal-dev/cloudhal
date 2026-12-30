/** What every request of an import in pages works with (RFC-0063 §3, #986). Worker-safe. */
import type { PageLimits } from "../export-pages/types.ts";
import type { StoragePair } from "../sync-bundle.ts";
import type { ImportPlanState } from "./state.ts";
import type { ImportTargetOptions } from "./types.ts";

export interface ImportContext {
  readonly to: StoragePair;
  readonly siteId: string;
  readonly target: ImportTargetOptions;
  readonly limits: PageLimits;
  readonly now: () => number;
  /** `plan` with more block names the target does not know; undefined when there are none new. */
  readonly withUnknown: typeof withUnknown;
}

/** Block names kept for the answer. */
const MAX_UNKNOWN = 200;

export function withUnknown(
  plan: ImportPlanState,
  names: readonly string[],
): ImportPlanState | undefined {
  const known = plan.unknownBlocks ?? [];
  const all = [...new Set([...known, ...names])].sort().slice(0, MAX_UNKNOWN);
  return all.length === known.length ? undefined : { ...plan, unknownBlocks: all };
}
