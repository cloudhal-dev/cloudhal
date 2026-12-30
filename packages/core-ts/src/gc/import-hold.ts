/**
 * The front of a sync import's first batch (RFC-0059 3a-C, #767): the writer guard, then the
 * site's **import hold**. `importSite` (`sync.ts`) commits its plan in batches of 500 statements,
 * so the import is not atomic across them: a body it refers to in a later batch could be marked,
 * re-checked and deleted by a sweep that starts between two batches (the guard in the first batch
 * only reads `gc_objects` at that moment).
 *
 * The hold closes that gap with the sweep's own lease: the first batch takes `gc_state`'s lease for
 * the site under an `import:` token until now + {@link GC_IMPORT_HOLD_MS}. A sweep never takes a
 * site whose lease is live (`pickSite`, `takeLease`), so no pass starts on the site until the hold
 * runs out. The hold is never released: an expired hold is a free lease for the next sweep, so a
 * stale one never wedges a site. A live sweep lease (any token that is not `import:`) fails the
 * batch the guard's way, `NOT NULL constraint failed: gc_objects.state` (`GcInProgressError`,
 * `gc_in_progress`), and the import is retried later.
 *
 * The token also names the site's **last import** to an export in pages (RFC-0063 §2): every import
 * that writes nodes or snapshots takes the hold again in its last graph batch (`sync-plan.ts`), so
 * the new nodes and the new token are seen together or not at all.
 * Worker-safe.
 */
import type { SqlStatement } from "@cloudhal/storage";
import { gcGuard } from "./guard.ts";

/**
 * How long an import holds the site against the sweep. `importSite` runs its batches back to
 * back in one request or one `cloudhal import` process: a Worker request ends within minutes and
 * a local import of the largest sites measured takes well under one, so an hour covers a whole
 * import with room, and a crashed import keeps the sweep off the site for an hour at most.
 */
export const GC_IMPORT_HOLD_MS = 60 * 60_000;
/** The lease token prefix of an import hold (sweeps use `gc_`). */
export const IMPORT_HOLD_PREFIX = "import:";

const token = () =>
  `${IMPORT_HOLD_PREFIX}${Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("")}`;

/**
 * The guard over `hashes` and the import hold, for the head of an import's first batch. `now` is
 * the plan's: a body swept before it is found gone by `recheckHeldBodies`, one swept after it is
 * inside the guard's quarantine however long the upload takes (#876).
 */
export function gcImportFront(
  siteId: string,
  hashes: Iterable<string>,
  now: number = Date.now(),
): SqlStatement[] {
  const at = new Date(now).toISOString();
  const until = new Date(now + GC_IMPORT_HOLD_MS).toISOString();
  return [
    ...gcGuard(siteId, hashes, new Date(now)),
    {
      // Fails (NOT NULL) while a sweep holds the site's lease: nothing of the batch lands.
      sql: `INSERT INTO gc_objects (site_id, kind, key, state, marked_at)
SELECT ?, 'body', 'gc:sweep-lease', NULL, ? WHERE EXISTS (
  SELECT 1 FROM gc_state WHERE site_id = ? AND lease_until >= ? AND lease_token NOT LIKE '${IMPORT_HOLD_PREFIX}%')`,
      params: [siteId, at, siteId, at],
    },
    { sql: "INSERT OR IGNORE INTO gc_state (site_id) VALUES (?)", params: [siteId] },
    {
      sql: `UPDATE gc_state SET lease_token = ?, lease_until = ?
WHERE site_id = ? AND (lease_until IS NULL OR lease_until < ? OR lease_token LIKE '${IMPORT_HOLD_PREFIX}%')`,
      params: [token(), until, siteId, at],
    },
  ];
}
