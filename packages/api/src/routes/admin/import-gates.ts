/** What an import asks of this deployment, as one bundle (`sync.ts`) or in pages (`import.ts`). */
import {
  GcInProgressError,
  InvariantError,
  isGcGuardError,
  type SiteGraphStore,
  SyncConflictError,
} from "@cloudhal/core-ts";
import { isD1Overloaded, isTransientD1Error } from "@cloudhal/storage";
import type { Context } from "hono";
import type { Env } from "../../context.ts";
import { badRequest } from "../../errors.ts";
import { OPERATOR_ACTOR } from "./shared.ts";

export const importGates = (store: SiteGraphStore) => ({
  gates: { enforced: (siteId: string) => store.gatesEnforced(siteId) },
  // RFC-0045 §1: the types only where the store's renderer reads them (`fields: 2`).
  fieldTypes: store.fieldTypes,
  // RFC-0051 §3: against the site Worker's catalog; a missing built-in refuses (409).
  catalog: store,
  actor: OPERATOR_ACTOR,
});

/**
 * Refusals a push answers with their own code and details instead of 400 bad_request (RFC-0008:
 * 409 gates_unsupported, 400 invalid_availability; RFC-0045: 409 fields_unsupported and, Amended
 * in 8, 409 reference_listings_unsupported, each with its issues; RFC-0063 §1: 409 site_changed,
 * with the nodes edited while the push was applied; §4: a push in pages that is over, or too large).
 */
const KEPT_CODES: ReadonlySet<string> = new Set([
  "gates_unsupported",
  "invalid_availability",
  "fields_unsupported",
  "reference_listings_unsupported",
  "catalog_unsupported",
  "site_changed",
  "import_replaced",
  "import_expired",
  "too_large",
]);

/** The answer to an import that failed; throws what the error handler has an answer for. */
export function importRefusal(c: Context<Env>, e: unknown): Response {
  if (e instanceof SyncConflictError)
    return c.json(
      { error: "conflict", message: e.message, details: { differing: e.differing } },
      409,
    );
  if (e instanceof InvariantError && KEPT_CODES.has(e.code)) throw e;
  // RFC-0059 3a-C: the sweep's guard refused the import; the error handler answers 409 gc_in_progress.
  if (e instanceof GcInProgressError || isGcGuardError(e)) throw e;
  // The database, not the push: the same request may pass a moment later.
  if (isTransientD1Error(e) || isD1Overloaded(e) || !(e instanceof Error)) throw e;
  throw badRequest(e.message);
}
