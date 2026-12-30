export class NotFoundError extends Error {
  override readonly name = "NotFoundError";
  readonly kind: string;
  readonly id: string;
  constructor(kind: string, id: string) {
    super(`${kind} ${id} not found`);
    this.kind = kind;
    this.id = id;
  }
}

/** Optimistic-locking failure: the node was modified since it was read. */
export class ConflictError extends Error {
  override readonly name = "ConflictError";
  readonly kind: string;
  readonly id: string;
  readonly expectedRev: number;
  readonly actualRev: number | undefined;
  constructor(kind: string, id: string, expectedRev: number, actualRev: number | undefined) {
    super(
      `${kind} ${id}: expected rev ${expectedRev} but found ${actualRev === undefined ? "none (deleted)" : actualRev}`,
    );
    this.kind = kind;
    this.id = id;
    this.expectedRev = expectedRev;
    this.actualRev = actualRev;
  }
}

/** A uniqueness rule was violated (e.g. two pages with the same locale + path). */
export class UniqueConstraintError extends Error {
  override readonly name = "UniqueConstraintError";
  readonly kind: string;
  readonly key: string;
  constructor(kind: string, key: string) {
    super(`${kind} with key "${key}" already exists`);
    this.kind = kind;
    this.key = key;
  }
}

/** The unique index behind "one node per locale in a translation group" (RFC-0033 invariant 2). */
export function isTranslationViolation(error: unknown): boolean {
  const msg =
    error instanceof Error
      ? `${error.message} ${error.cause instanceof Error ? error.cause.message : ""}`
      : String(error);
  return /nodes_translation_locale|json_extract\(body, '\$\.translation\.group'\)/i.test(msg);
}

/**
 * RFC-0045 §2.1: the `entry_refs` rows `INSERT` found no definition for a key at batch time (a
 * concurrent definitions change). Matched by message only, so any other constraint failure still
 * surfaces as itself.
 */
export function isSharedNullViolation(error: unknown): boolean {
  const msg =
    error instanceof Error
      ? `${error.message} ${error.cause instanceof Error ? error.cause.message : ""}`
      : String(error);
  return /NOT NULL constraint failed: entry_refs\.shared/.test(msg);
}

/**
 * RFC-0059 3a-C (#767): the sweep's writer guard (`gc/guard.ts`) failed: a body the snapshot needs
 * is being deleted, or was within the quarantine. Matched by the guard's own column only, so any
 * other NOT NULL failure still surfaces as itself.
 */
export function isGcGuardError(error: unknown): boolean {
  const msg =
    error instanceof Error
      ? `${error.message} ${error.cause instanceof Error ? error.cause.message : ""}`
      : String(error);
  return msg.includes("NOT NULL constraint failed: gc_objects.state");
}

/**
 * A snapshot write refused by the sweep's writer guard: a retryable conflict (409 `conflict`,
 * `details.code` `gc_in_progress`). Nothing of the batch was written; the same write succeeds once
 * the sweep's quarantine (15 minutes after the delete) has passed, with no pass in between (#876).
 */
export class GcInProgressError extends ConflictError {
  readonly code = "gc_in_progress";
  constructor(siteId: string) {
    super("snapshot", siteId, 0, undefined);
    this.message = `site ${siteId}: a body this snapshot needs is being collected by the retention sweep (gc_in_progress); retry in a few minutes`;
  }
}

/** The snapshot was to land on one that is not the site's newest any more; nothing was written. */
export class SnapshotMovedError extends Error {
  override readonly name = "SnapshotMovedError";
  constructor(siteId: string, onto: string) {
    super(`site ${siteId}: ${onto} is not its newest snapshot any more`);
  }
}

/** A `.catch` that turns the writer guard's failure into `GcInProgressError`; anything else as it is. */
export function gcConflict(siteId: string): (error: unknown) => never {
  return (error) => {
    if (isGcGuardError(error)) throw new GcInProgressError(siteId);
    throw error;
  };
}

export function isUniqueViolation(error: unknown): boolean {
  const msg =
    error instanceof Error
      ? `${error.message} ${error.cause instanceof Error ? error.cause.message : ""}`
      : String(error);
  return /UNIQUE constraint failed/i.test(msg);
}

/**
 * Why a taxonomy, term, redirect or assignment write was refused (RFC-0002 §3). Callers map codes
 * to API/MCP errors; `details` carries machine-readable context (counts, ids, suggestions).
 */
export type InvariantCode =
  /** Invariant 1: `primary` is not one of `ids`. */
  | "primary_not_assigned"
  /** Invariant 2: a review/published entry lacks a required taxonomy's primary term. */
  | "required_term"
  /** Invariant 3: unknown taxonomy key, a term of another taxonomy or site, or a collection the taxonomy does not apply to. */
  | "invalid_assignment"
  /** Invariant 4: a retired term was assigned. */
  | "term_not_assignable"
  /** Invariant 5: more terms than `maxPerEntry`, or more than 60 term ids on one entry. */
  | "too_many_terms"
  /** Invariant 7: a reserved taxonomy key, or an attempt to change a key. */
  | "reserved_key"
  /** A field the operation may not change (e.g. a term's slug through `updateTerm`). */
  | "immutable_field"
  /** Invariant 8: the slug is in use or reserved by a term's slug history. */
  | "slug_taken"
  /** Invariant 9: parent in a flat taxonomy, or a parent that is retired / of another taxonomy. */
  | "invalid_parent"
  /** Invariant 9: the move would create a cycle. */
  | "cycle"
  /** Invariant 9: the hierarchy would be deeper than 5 levels. */
  | "too_deep"
  /** Invariants 10, 11: the term's status does not allow the operation. */
  | "invalid_status"
  /** Invariant 11: proposed terms are not allowed in this taxonomy (`allowNewTerms: none`). */
  | "not_allowed"
  /** Invariant 12: labels lack the site's default locale, or an alternative name collides. */
  | "invalid_labels"
  /** Invariant 13: an archive base path collides with a page, a collection or another taxonomy. */
  | "path_conflict"
  /** Invariant 14: a redirect from a served path, to itself, into a loop, or 302 outside manual. */
  | "invalid_redirect"
  /** A governance operation would touch more than 400 entries (or 1,000 statements); a menu over 500 items or 100 per level. */
  | "too_large"
  /** RFC-0003 invariant 9: a menu item targets a node that does not exist in the site (or a retired term). */
  | "unknown_target"
  /** RFC-0003: a menu operation names an item id the menu does not have. */
  | "unknown_item"
  /** RFC-0003 invariants 6, 7: a label is empty, too long, has control characters, a locale the site lacks, or the default locale is missing. */
  | "invalid_label"
  /** RFC-0003 invariants 2, 3, 8: duplicate or malformed item ids, an empty group, a bad external link or operation. */
  | "invalid_menu"
  /** RFC-0003 invariant 1: the site already has a menu under this key. */
  | "key_taken"
  // ── RFC-0004 (assets and media) ──
  /** The file's (sniffed) type is not accepted, or not from this actor (SVG from agents). */
  | "unsupported_type"
  /** The declared type or file extension disagrees with the sniffed type. */
  | "type_mismatch"
  /** An image over 12,000 px per side or 50 megapixels. */
  | "too_many_pixels"
  /** An SVG with script, event handlers, external references or a DTD. */
  | "svg_unsafe"
  /** RFC-0055 §9: a caption file that is not plain WebVTT cues (markup, STYLE, no cues). */
  | "caption_invalid"
  /** Metadata that cannot be stripped safely (AVIF with Exif or XMP, answer 14). */
  | "metadata_unsupported"
  /** The site's media storage quota would be exceeded. */
  | "quota_exceeded"
  /** The content was taken down (invariant 11). */
  | "purged"
  /** Invariant 9: the asset is referenced; `details.uses` lists where. */
  | "in_use"
  /** Invariant 7: an `assetId` or `asset:<id>` that names no asset of this site. */
  | "unknown_asset"
  /** Invariant 6: a retired asset was newly referenced. */
  | "retired_asset"
  /** The server-side fetch refused the URL (scheme, host, address, redirect, allowlist). */
  | "fetch_blocked"
  /** The server-side fetch failed (network, status, size, time, content type). */
  | "fetch_failed"
  /** Garbage collection holds the content right now; try again in a few seconds. */
  | "retry"
  // ── RFC-0048 (agent upload links) ──
  /** The received bytes' SHA-256 is not the declared one. */
  | "checksum_mismatch"
  /** The body is shorter or longer than the declared size. */
  | "size_mismatch"
  /** The link was used already (bytes being received, received or completed). */
  | "upload_used"
  /** The link expired before the PUT started, or the bytes were not completed in time. */
  | "upload_expired"
  /** Three PUTs were refused; the link is spent. */
  | "too_many_attempts"
  /** The key (10) or the site (50) holds too many open uploads. */
  | "too_many_uploads"
  /** `complete_upload` before the bytes arrived. */
  | "upload_pending"
  /** Invariant 12: the path is reserved for media URLs (`/media/<16 hex>/…`). */
  | "reserved_path"
  /** A site bundle references media bytes the target does not have. */
  | "missing_media"
  /** Invariants 4 and 5: the asset's fields break a kind, storage or immutability rule. */
  | "invalid_asset"
  // ── RFC-0008 (time gates) ──
  /** `availability` without a gate, with a gate that does not parse, or `from` not before `until`. */
  | "invalid_availability"
  /** S15: the site's renderer has not confirmed it enforces gates; `availability` is refused. */
  | "gates_unsupported"
  /** §4.1: `Site.timeZone` is not a zone the writing runtime knows (`Intl.supportedValuesOf`, `UTC`). */
  | "invalid_time_zone"
  // ── RFC-0008 (releases) ──
  /** §6.2: the node is held by a release awaiting approval, scheduled or running; unschedule it first. */
  | "scheduled_locked"
  // ── RFC-0015 (block registry) ──
  /** A component section's props break its block type's schema (`details.issues`). */
  | "invalid_props"
  // ── RFC-0020 (surfaces) ──
  /** A surface breaks its tree, catalog, bindings or limits (`details.issues`, JSON Pointers). */
  | "invalid_surface"
  // ── RFC-0019 (corrections) ──
  /** §2: a correction that has been live was removed, or its kind or (by an agent) its note changed. */
  | "correction_locked"
  // ── RFC-0033 (multilingual publishing) ──
  /** Invariant 1: a page's or entry's locale is not one of the site's locales. */
  | "locale_not_enabled"
  /** Invariants 2–6: a translation link that does not hold (group, source, method, provenance, review). */
  | "invalid_translation"
  /** Invariant 2: the group already has a node in that locale. */
  | "translation_exists"
  /** Invariant 5: a machine translation in a review-required collection was published unreviewed. */
  | "review_required"
  /** RFC-0034 invariant 1: the hostname already serves another site of the installation. */
  | "host_taken"
  // ── RFC-0040 (first-class collections) ──
  /** An entry or tool names a collection that is neither declared, in use, nor `posts`. */
  | "collection_undeclared"
  /** A declared collection with entries (or named by a taxonomy) cannot be undeclared. */
  | "collection_in_use"
  /** `create_collection` for a key that is already declared. */
  | "collection_exists"
  // ── RFC-0041 (typed custom fields); `details.issues` lists every problem with its path ──
  /** Field values that do not fit their definitions (or several kinds of problem at once). */
  | "invalid_fields"
  /** A new key without a definition in a collection that has definitions. */
  | "unknown_field"
  /** A translation holds its own copy of a non-localized value. */
  | "field_not_localized"
  /** An entry in review or published lacks a `requiredToPublish` value. */
  | "required_field"
  /** A field key that is a built-in entry property or JavaScript name. */
  | "field_key_reserved"
  /** A field key used twice in one collection. */
  | "field_key_duplicate"
  /** A select option value listed twice. */
  | "field_option_duplicate"
  /** A number field's `minimum` above its `maximum`. */
  | "field_bounds"
  /** More fields than a collection (30) or a site (200) may have, or options than a select (50). */
  | "too_many_fields"
  /** A definition change that could lose or reinterpret stored values; it needs a field operation. */
  | "field_change_needs_operation"
  /** RFC-0041 §6: another field operation is still rewriting this collection's entries. */
  | "operation_in_progress"
  /** RFC-0041 §6: values a type change cannot convert, without `onInvalid: "clear"` (`details.report`). */
  | "field_values_unconvertible"
  /** RFC-0041 §6: the field operation has not finished (revert waits for it), or was already reverted. */
  | "field_operation_incomplete"
  // ── RFC-0042 (collections stage 3); `details.issues` lists every problem with its path ──
  /** §4: a listing's `where`/`orderBy` names an unlisted field, an operator or value its type does not take. */
  | "invalid_query"
  /** §4: a field `contentList` sections or the collection's settings filter, sort, expire or map by would be dropped, unlisted or retyped (`details.pages`). */
  | "list_field_in_use"
  /** §2: a structured-data preset that does not fit the type's table or the collection's fields. */
  | "structured_data_invalid"
  /** §3: `expiry.field` is not a date or datetime field of the collection. */
  | "invalid_expiry"
  // ── RFC-0045 (collections stage 4) ──
  /** §1: a reference or repeater definition where the site's renderer cannot read them (no capability). */
  | "fields_unsupported"
  /** §1: a reference's `collections` names a collection the site neither declares nor uses. */
  | "reference_target_unknown"
  /** §1: more than 100 reference values in one entry, across fields and repeater items. */
  | "too_many_references"
  /** §2.1: a reference names a group with no usable member of this site in an allowed collection (422). */
  | "unknown_entry"
  /** §2.2: a move would leave a group a published entry shows without a member in a collection its field allows. */
  | "reference_target_moved"
  /** §2.2: the delete or group change would strand a reference a published entry shows (`details.referrers`). */
  | "entry_referenced"
  /** §1, §2.2: other nodes of the site use this node's id as their translation group. */
  | "translation_group_in_use"
  /** §2.2: a field operation converting text into references is running in a target collection. */
  | "field_operation_running"
  /** §2.6: field operations on reference and repeater fields come with rollout step 4. */
  | "field_operation_unsupported"
  /** §2.8: adding a reference or repeater field over a key entries already hold. */
  | "field_key_in_use"
  /** §3: translated repeater items go into a list of a length other than the source's. */
  | "translation_shape_mismatch"
  /** §4: a repeater cannot be a list field (and a newly listed field is checked by type). */
  | "list_field_type"
  /** Amended in 8: listings, conditions or structured data by reference where the site's renderer is older than `fields: 3`. */
  | "reference_listings_unsupported"
  // ── RFC-0051 (catalog contract) ──
  /** §2: `blocks rename` from or to a built-in, primitive or `ch-` name, or to a name the theme lacks. */
  | "block_rename_refused"
  /** §3: a fresh name no registry of the site knows (422; `details.issues[].alternatives`). */
  | "unknown_component"
  /** §3: a fresh entry the site's renderer does not draw yet (409; deploy its site Worker). */
  | "catalog_unsupported"
  // ── RFC-0053 §6 (reader forms) ──
  /** A write that adds or changes a Form, by a writer without `forms:write` (403; `details.scope`). */
  | "missing_scope"
  // ── RFC-0059 §4.4 (the squash) ──
  /** The snapshot was folded into `details.squashedInto` and has no node list any more (409). */
  | "snapshot_squashed"
  // ── RFC-0063 §1 (site imports) ──
  /** The site's nodes changed between an import's plan and its write; none was overwritten (409). */
  | "site_changed"
  /** §4: another import of the site started; this one can write nothing more (409). */
  | "import_replaced"
  /** §4: the import's hour without a request ran out; start again (409). */
  | "import_expired";

export class InvariantError extends Error {
  override readonly name = "InvariantError";
  readonly code: InvariantCode;
  readonly details: Readonly<Record<string, unknown>>;
  constructor(code: InvariantCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

/**
 * RFC-0008 §6.2: a node held by a release (awaiting approval, scheduled or running) is locked — an
 * update or delete is refused (`409 scheduled_locked`), as is publishing a snapshot that would move
 * its live version. `details` names the node, the release, its state and its time; people may
 * "Unschedule and edit" or "Edit and re-approve", agents ask a person.
 */
export class ScheduledLockedError extends InvariantError {
  readonly nodeId: string;
  readonly releaseId: string;
  constructor(hold: {
    nodeId: string;
    releaseId: string;
    state: string;
    executeAt?: string | undefined;
    title?: string | undefined;
  }) {
    super(
      "scheduled_locked",
      `${hold.nodeId} is scheduled in release ${hold.releaseId}${hold.executeAt ? ` for ${hold.executeAt}` : ""} (${hold.state}); it is locked until the release is unscheduled, edited and re-approved, or finished`,
      {
        nodeId: hold.nodeId,
        releaseId: hold.releaseId,
        state: hold.state,
        ...(hold.executeAt ? { executeAt: hold.executeAt } : {}),
        ...(hold.title ? { title: hold.title } : {}),
      },
    );
    this.nodeId = hold.nodeId;
    this.releaseId = hold.releaseId;
  }
}

/**
 * RFC-0059 §4.4: `snapshotId` was folded into a later snapshot of the same session. Its header
 * stays, its list of nodes is gone, so it cannot be published, compared or previewed; `squashedInto`
 * can. A rollback to it needs that id confirmed.
 */
export class SnapshotSquashedError extends InvariantError {
  readonly snapshotId: string;
  readonly squashedInto: string;
  constructor(snapshotId: string, squashedInto: string) {
    super(
      "snapshot_squashed",
      `snapshot ${snapshotId} was folded into snapshot ${squashedInto} by the site's history setting: its header is kept, its content is not; use ${squashedInto}`,
      { snapshotId, squashedInto },
    );
    this.snapshotId = snapshotId;
    this.squashedInto = squashedInto;
  }
}

/** The `op_guards` assertion of a multi-node batch failed: a node moved since it was read. */
export function isOpGuardViolation(error: unknown): boolean {
  const msg =
    error instanceof Error
      ? `${error.message} ${error.cause instanceof Error ? error.cause.message : ""}`
      : String(error);
  return /NOT NULL constraint failed: op_guards\.ok/i.test(msg);
}
