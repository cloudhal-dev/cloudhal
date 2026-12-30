import { OwnLimitError } from "@cloudhal/agent-runtime";
import { AnalyticsError } from "@cloudhal/analytics";
import { CommentsError } from "@cloudhal/comments";
import { ContractValidationError } from "@cloudhal/core-contracts";
import {
  ConflictError,
  FilterError,
  GcInProgressError,
  type InvariantCode,
  InvariantError,
  isGcGuardError,
  NotFoundError,
  OVERLOAD_MESSAGE,
  OVERLOAD_WAIT_SECONDS,
  UniqueConstraintError,
} from "@cloudhal/core-ts";
import { isD1Overloaded } from "@cloudhal/storage";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { AuthError } from "./auth.ts";

/** A 409's details; RFC-0058 C4b adds `issues`, the pointers a structural change took. */
function conflictDetails(err: ConflictError): Record<string, unknown> {
  const issues = (err as { issues?: unknown }).issues;
  return {
    kind: err.kind,
    id: err.id,
    expectedRev: err.expectedRev,
    actualRev: err.actualRev,
    ...(Array.isArray(issues) ? { issues } : {}),
    // RFC-0059 3a-C: `gc_in_progress`, a retryable conflict with the retention sweep.
    ...(err instanceof GcInProgressError ? { code: err.code } : {}),
  };
}

export interface ApiErrorBody {
  error: string;
  message: string;
  details?: unknown;
}

/**
 * HTTP status of each RFC-0002 invariant code: 409 when the request collides with the site's
 * current state (a slug or archive path someone holds, an operation too large for one batch), 400
 * for a request that can never succeed as written, 422 for a well-formed request the data
 * invariants refuse right now.
 */
export const INVARIANT_STATUS: Record<InvariantCode, 400 | 403 | 409 | 410 | 415 | 422 | 503> = {
  // RFC-0004 (assets and media)
  unsupported_type: 415,
  type_mismatch: 415,
  too_many_pixels: 422,
  svg_unsafe: 422,
  caption_invalid: 422,
  metadata_unsupported: 422,
  quota_exceeded: 409,
  purged: 410,
  in_use: 409,
  unknown_asset: 422,
  retired_asset: 422,
  fetch_blocked: 422,
  fetch_failed: 422,
  retry: 503,
  reserved_path: 409,
  missing_media: 409,
  invalid_asset: 400,
  // RFC-0048 (agent upload links): a body that can never match is 400, a spent link 410, a
  // limit or a pending upload 409.
  checksum_mismatch: 400,
  size_mismatch: 400,
  upload_used: 410,
  upload_expired: 410,
  too_many_attempts: 410,
  too_many_uploads: 409,
  upload_pending: 409,
  // RFC-0015 (block registry)
  invalid_props: 422,
  // RFC-0020 (surfaces)
  invalid_surface: 422,
  // RFC-0019 (corrections)
  correction_locked: 422,
  // RFC-0033 (multilingual publishing)
  locale_not_enabled: 422,
  invalid_translation: 400,
  translation_exists: 409,
  review_required: 422,
  host_taken: 409,
  // RFC-0008 (time gates)
  invalid_availability: 400,
  gates_unsupported: 409,
  invalid_time_zone: 400,
  scheduled_locked: 409,
  // RFC-0002
  too_large: 409,
  slug_taken: 409,
  path_conflict: 409,
  // RFC-0040
  collection_undeclared: 422,
  collection_in_use: 409,
  collection_exists: 409,
  // RFC-0041 (typed custom fields): values and definitions the data rules refuse are 422, rules
  // a request can never meet as written 400, and a change that would lose stored values 409.
  invalid_fields: 422,
  unknown_field: 422,
  field_not_localized: 422,
  required_field: 422,
  too_many_fields: 422,
  field_key_reserved: 400,
  field_key_duplicate: 400,
  field_option_duplicate: 400,
  field_bounds: 400,
  field_change_needs_operation: 409,
  // RFC-0041 §6 field operations: one at a time per collection, values a type change would lose.
  operation_in_progress: 409,
  field_values_unconvertible: 422,
  field_operation_incomplete: 409,
  // RFC-0042 (collections stage 3): a query or setting that does not fit the collection's fields
  // is 422; dropping or retyping a list field sections still use collides with them, 409.
  invalid_query: 422,
  structured_data_invalid: 422,
  invalid_expiry: 422,
  list_field_in_use: 409,
  // RFC-0045 (collections stage 4): a type this server does not take yet is 409, like
  // gates_unsupported (a deploy, not the request, changes the answer); the rest 422.
  fields_unsupported: 409,
  reference_target_unknown: 422,
  too_many_references: 422,
  // §2: a target that is not there is 422; what another entry or a running operation holds, 409.
  unknown_entry: 422,
  translation_shape_mismatch: 409,
  reference_target_moved: 409,
  entry_referenced: 409,
  translation_group_in_use: 409,
  field_operation_running: 409,
  field_operation_unsupported: 409,
  field_key_in_use: 409,
  // Amended in 8: a repeater list field is the request's own problem (422); a renderer older
  // than step 8 is a deploy away (409, like fields_unsupported).
  list_field_type: 422,
  reference_listings_unsupported: 409,
  // RFC-0051 §2: `cloudhal blocks rename` that can never run as written.
  block_rename_refused: 422,
  // RFC-0051 §3: a name no registry of the site knows (the request's own problem); a component
  // the site's renderer does not draw yet (a deploy away, like fields_unsupported).
  unknown_component: 422,
  catalog_unsupported: 409,
  // RFC-0053 §6: a Form added or changed by someone without `forms:write`.
  missing_scope: 403,
  // RFC-0059 §4.4: a snapshot folded into another one (`details.squashedInto`)
  snapshot_squashed: 409,
  // RFC-0063 §1: a push whose site was edited while it was applied (`details.nodes`, `total`)
  site_changed: 409,
  // RFC-0063 §4: a push in pages that another one replaced, or that paused for over an hour
  import_replaced: 409,
  import_expired: 409,
  reserved_key: 400,
  immutable_field: 400,
  primary_not_assigned: 422,
  required_term: 422,
  invalid_assignment: 422,
  term_not_assignable: 422,
  too_many_terms: 422,
  invalid_parent: 422,
  cycle: 422,
  too_deep: 422,
  invalid_status: 422,
  not_allowed: 422,
  invalid_labels: 422,
  invalid_redirect: 422,
  // RFC-0003 menus (`routes/menus.ts`).
  key_taken: 409,
  unknown_target: 422,
  unknown_item: 422,
  invalid_label: 422,
  invalid_menu: 422,
};

/** In a query string `+` must be sent as `%2B`: form encoding turns it into a space (RFC-0002 §5). */
const PLUS_HINT = "In a query string, send '+' as %2B; a bare '+' arrives as a space.";

/** Maps domain errors to HTTP responses. Everything else is a 500 with a generic message. */
export function errorHandler(thrown: Error, c: Context): Response {
  // RFC-0059 3a-C: a writer guard's failure that reached here unmapped (an import) is a 409 too.
  const err = isGcGuardError(thrown) ? new GcInProgressError(c.req.param("siteId") ?? "") : thrown;
  if (err instanceof HTTPException) return err.getResponse();
  if (err instanceof AuthError)
    return c.json<ApiErrorBody>({ error: err.code, message: err.message }, err.status);
  if (err instanceof OwnLimitError)
    return c.json<ApiErrorBody>(
      { error: "not_own", message: err.message, details: { code: err.code } },
      403,
    );
  if (err instanceof ContractValidationError) {
    return c.json<ApiErrorBody>(
      { error: "validation", message: err.message, details: err.errors },
      400,
    );
  }
  if (err instanceof InvariantError) {
    return c.json<ApiErrorBody>(
      { error: err.code, message: err.message, details: err.details },
      INVARIANT_STATUS[err.code] ?? 422,
    );
  }
  if (err instanceof FilterError) {
    const spaced = err.code === "syntax" && (c.req.query("filter") ?? "").includes(" ");
    return c.json<ApiErrorBody>(
      {
        error: err.code,
        message: spaced ? `${err.message}. ${PLUS_HINT}` : err.message,
        details: { unknown: err.unknown },
      },
      400,
    );
  }
  if (err instanceof ConflictError) {
    return c.json<ApiErrorBody>(
      {
        error: "conflict",
        message: err.message,
        details: conflictDetails(err),
      },
      409,
    );
  }
  if (err instanceof UniqueConstraintError) {
    return c.json<ApiErrorBody>(
      { error: "unique", message: err.message, details: { kind: err.kind, key: err.key } },
      409,
    );
  }
  if (err instanceof NotFoundError) {
    return c.json<ApiErrorBody>({ error: "not_found", message: err.message }, 404);
  }
  if (err instanceof AnalyticsError) return analyticsError(err, c);
  // RFC-0007: comment store errors carry stable codes.
  if (err instanceof CommentsError)
    return c.json<ApiErrorBody>(
      { error: err.code, message: err.message },
      err.code === "not_found"
        ? 404
        : err.code === "conflict"
          ? 409
          : err.code === "forbidden"
            ? 403
            : 400,
    );
  console.error(err);
  if (isD1Overloaded(err)) return overloaded().getResponse();
  return c.json<ApiErrorBody>({ error: "internal", message: "internal error" }, 500);
}

/**
 * Analytics errors (RFC-0006 §7.3, §9.2): `invalid_query` and `invalid_settings` 400, `conflict`
 * 409 (stale settings `rev`), `analytics_unavailable` 503 with `retryable` and `Retry-After: 30`,
 * `analytics_query_failed` 502 (the message never names the dataset).
 */
function analyticsError(err: AnalyticsError, c: Context): Response {
  switch (err.code) {
    case "invalid_query":
    case "invalid_settings":
    case "unsupported_query":
      return c.json<ApiErrorBody>({ error: err.code, message: err.message }, 400);
    case "conflict":
      return c.json<ApiErrorBody>(
        { error: "conflict", message: err.message, details: { kind: "analyticsSettings" } },
        409,
      );
    case "analytics_query_failed":
      return c.json<ApiErrorBody>({ error: err.code, message: err.message }, 502);
    default:
      c.header("retry-after", "30");
      return c.json<ApiErrorBody>(
        {
          error: "analytics_unavailable",
          message: err.message,
          details: { retryable: err.retryable || err.code === "analytics_budget_exceeded" },
        },
        503,
      );
  }
}

/** 503 `overloaded` with `Retry-After`: D1 refused the request (#984). */
export function overloaded(): HTTPException {
  const body: ApiErrorBody = {
    error: "overloaded",
    message: OVERLOAD_MESSAGE,
    details: { retryable: true, retryAfterSeconds: OVERLOAD_WAIT_SECONDS },
  };
  const headers = { "retry-after": String(OVERLOAD_WAIT_SECONDS) };
  return new HTTPException(503, { res: Response.json(body, { status: 503, headers }) });
}

export function notFound(message: string): HTTPException {
  return new HTTPException(404, {
    res: Response.json({ error: "not_found", message }, { status: 404 }),
  });
}

export function badRequest(message: string): HTTPException {
  return new HTTPException(400, {
    res: Response.json({ error: "bad_request", message }, { status: 400 }),
  });
}

export function unauthorized(): HTTPException {
  return new HTTPException(401, {
    res: Response.json({ error: "unauthorized", message: "sign in required" }, { status: 401 }),
  });
}

/** A JSON error with any status (RFC-0005 codes: `missing_scope`, `rank`, `invite_gone`, …). */
export function apiError(
  status: 400 | 401 | 403 | 404 | 409 | 410 | 413 | 415 | 422 | 426 | 429 | 502 | 503,
  error: string,
  message: string,
  details?: unknown,
): HTTPException {
  return new HTTPException(status, {
    res: Response.json(
      { error, message, ...(details === undefined ? {} : { details }) },
      { status },
    ),
  });
}

/** 403 for a person whose role lacks `scope`. */
export function missingScope(scope: string, message?: string): HTTPException {
  return apiError(403, "missing_scope", message ?? `your role does not include ${scope}`, {
    scope,
  });
}
