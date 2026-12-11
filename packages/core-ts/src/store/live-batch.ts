/**
 * RFC-0058 §5 for the store's batch writers that rewrite entries without `updateContentEntry`:
 * term merges and retirements (RFC-0002 §4.3, a proposed term's review included) and the tags
 * migration. Before the operation, the rooms of the entries it will change are asked (`held`,
 * with each entry as the write will leave it, as far as that is known before it runs), the way
 * `LiveNotifier.around` asks for a page or entry write: a room whose unflushed ops the write
 * touches checkpoints first, and the operation, which reads its entries after that, writes on top.
 * After it, the entries whose row changed are told to the rooms that hold them
 * (`tellChangedNodes`, at most `LIVE_BATCH_MAX`), also when the operation failed part way (the
 * migration commits in batches). Asking takes at most one budget (`LIVE_OBSERVER_BUDGET_MS`) in
 * all, and telling is bounded per room: a slow room never fails the write.
 *
 * A release's apply (RFC-0008 §6.3, `release-apply.ts`) is not here: its batch writes the site
 * row, the snapshot and the release's own rows, never a page or entry row, so no room's draft
 * changes (`live-room-external.test.ts` in `@cloudhal/mcp-server` pins it).
 */
import type { Actor, ContentEntry, LiveWriteVia, NodeRef, Term } from "@cloudhal/core-contracts";
import type { SqlDriver, SqlValue } from "@cloudhal/storage";
import { STORE_ACTOR, withinLiveBudget } from "../live-observer.ts";
import {
  type MigrationContext,
  migrateTagsToTerms,
  type TagsMigrationResult,
} from "../tags-migration.ts";
import type { ReviewDecision } from "../taxonomy.ts";
import { LIVE_BATCH_MAX, type LiveNotifier, tellChangedNodes } from "./live-notify.ts";

/** Rooms asked at a time. */
const ASK_PARALLEL = 16;

/** An entry the operation will change: its row as read, and as the write will leave it. */
interface Planned {
  readonly ref: NodeRef;
  readonly next: ContentEntry;
}

interface EntryBatch {
  readonly siteId: string;
  readonly actor: Actor;
  readonly via: LiveWriteVia;
  /** The entries the operation will change (at most `LIVE_BATCH_MAX`). */
  plan(sql: SqlDriver): Promise<Planned[]>;
}

type EntryRow = { id: string; rev: number; hash: string; body: string };

const refOf = (r: { id: string; rev: number; hash: string }): NodeRef => ({
  id: r.id,
  kind: "contentEntry",
  rev: r.rev,
  hash: r.hash,
});

/** The site's entries matching `where`, by id, at most `LIVE_BATCH_MAX`. */
async function entryRows(
  sql: SqlDriver,
  siteId: string,
  where: { sql: string; params: SqlValue[] },
): Promise<EntryRow[]> {
  return sql.all<EntryRow>(
    `SELECT id, rev, hash, body FROM nodes WHERE site_id = ? AND kind = 'contentEntry' AND ${where.sql} ORDER BY id LIMIT ${LIVE_BATCH_MAX}`,
    [siteId, ...where.params],
  );
}

/** `entry` with the terms of `map` replaced (`null`: removed), in every taxonomy. */
function reassigned(entry: ContentEntry, map: ReadonlyMap<string, string | null>): ContentEntry {
  const terms: NonNullable<ContentEntry["terms"]> = {};
  for (const [key, a] of Object.entries(entry.terms ?? {})) {
    if (!a) continue;
    const to = (id: string) => (map.has(id) ? map.get(id) : id);
    const ids = [...new Set(a.ids.map(to).filter((id): id is string => typeof id === "string"))];
    const primary = a.primary === undefined ? undefined : to(a.primary);
    if (ids.length > 0)
      terms[key] = { ids: ids as [string, ...string[]], ...(primary ? { primary } : {}) };
  }
  return { ...entry, terms };
}

/** The entries assigned any key of `map`, as the merge or retirement will leave them. */
function termUsers(siteId: string, map: ReadonlyMap<string, string | null>): EntryBatch {
  return {
    siteId,
    actor: STORE_ACTOR,
    via: "api",
    async plan(sql) {
      const rows = await entryRows(sql, siteId, {
        sql: "EXISTS (SELECT 1 FROM json_each(body, '$.terms') a, json_each(a.value, '$.ids') i WHERE i.value IN (SELECT value FROM json_each(?)))",
        params: [JSON.stringify([...map.keys()])],
      });
      return rows.map((r) => ({
        ref: refOf(r),
        next: reassigned(JSON.parse(r.body) as ContentEntry, map),
      }));
    },
  };
}

/** Asks the rooms of `planned` (see the module comment); those that hold their entry. */
async function askRooms(
  live: LiveNotifier,
  siteId: string,
  planned: readonly Planned[],
): Promise<readonly Planned[]> {
  const held: Planned[] = [];
  const ask = async () => {
    for (let i = 0; i < planned.length; i += ASK_PARALLEL)
      await Promise.all(
        planned.slice(i, i + ASK_PARALLEL).map(async (p) => {
          const node = { kind: "entry" as const, id: p.ref.id };
          if (await live.held({ siteId, node, next: p.next })) held.push(p);
        }),
      );
    return true;
  };
  // Rooms late as a whole are told after, as a single late room is (`LiveNotifier.held`).
  return (await withinLiveBudget(ask, false)) ? held : planned;
}

/** `write` between the rooms' two calls (see the module comment). */
async function aroundEntries<T>(
  live: LiveNotifier,
  batch: EntryBatch,
  write: () => Promise<T>,
): Promise<T> {
  const sql = live.sql;
  if (!live.observing || !sql) return write();
  let held: readonly Planned[] = [];
  try {
    held = await askRooms(live, batch.siteId, await batch.plan(sql));
  } catch (e) {
    console.warn(`cloudhal: live rooms not asked: ${e instanceof Error ? e.message : String(e)}`);
  }
  try {
    return await write();
  } finally {
    if (held.length > 0) await tellRooms(live, sql, batch, held);
  }
}

/** The entries of `held` whose row the operation changed, told to their rooms. Never throws. */
async function tellRooms(
  live: LiveNotifier,
  sql: SqlDriver,
  batch: EntryBatch,
  held: readonly Planned[],
): Promise<void> {
  try {
    const after = await sql.all<{ id: string; rev: number; hash: string }>(
      "SELECT id, rev, hash FROM nodes WHERE site_id = ? AND kind = 'contentEntry' AND id IN (SELECT value FROM json_each(?))",
      [batch.siteId, JSON.stringify(held.map((p) => p.ref.id))],
    );
    await tellChangedNodes(
      { liveChanged: (change) => live.changed(change) },
      {
        siteId: batch.siteId,
        before: held.map((p) => p.ref),
        after: after.map(refOf),
        actor: batch.actor,
        via: batch.via,
      },
    );
  } catch (e) {
    console.warn(`cloudhal: live rooms not told: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** `mergeTerms`: entries on a source move to the target. */
export function liveMerge<T>(
  live: LiveNotifier,
  sources: readonly Term[],
  target: Term,
  write: () => Promise<T>,
): Promise<T> {
  const map = new Map<string, string | null>(sources.map((s) => [s.id, target.id]));
  return aroundEntries(live, termUsers(target.siteId, map), write);
}

/** `retireTerm`: the term leaves every entry. */
export function liveRetire<T>(live: LiveNotifier, term: Term, write: () => Promise<T>): Promise<T> {
  return aroundEntries(live, termUsers(term.siteId, new Map([[term.id, null]])), write);
}

/** `reviewTerm`: a merge or a rejection (a retirement) rewrites entries; an approval writes none. */
export function liveReview<T>(
  live: LiveNotifier,
  term: Term,
  decision: ReviewDecision,
  write: () => Promise<T>,
): Promise<T> {
  if ("mergeInto" in decision) return liveMerge(live, [term], decision.mergeInto, write);
  if ("reject" in decision) return liveRetire(live, term, write);
  return write();
}

/**
 * The tags migration: entries that still carry `tags` lose them for `terms.tag` (the terms do not
 * exist yet, so the rooms are asked with `tags` emptied). A dry run writes nothing.
 */
export function liveTagsMigration(
  live: LiveNotifier,
  ctx: MigrationContext,
  run: { siteId: string; actor: Actor; options?: { dryRun?: boolean } | undefined },
): Promise<TagsMigrationResult> {
  const { siteId, actor, options } = run;
  const write = () => migrateTagsToTerms(ctx, siteId, actor, options);
  if (options?.dryRun) return write();
  return aroundEntries(
    live,
    {
      siteId,
      actor,
      via: "api",
      async plan(sql) {
        const rows = await entryRows(sql, siteId, {
          sql: "json_array_length(body, '$.tags') > 0",
          params: [],
        });
        return rows.map((r) => ({
          ref: refOf(r),
          next: { ...(JSON.parse(r.body) as ContentEntry), tags: [] },
        }));
      },
    },
    write,
  );
}
