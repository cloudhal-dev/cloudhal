/**
 * Entries a lazy snapshot lists from its index (RFC-0059 §3, phase 2b, #675). Past
 * `LAZY_BODY_BYTES` a snapshot source loads index records instead of entry bodies: each listed
 * entry is a `ContentEntry` with an empty body (`{ format, value: "" }`) and only the fields the
 * record kept (`entry-record.ts` in core-ts). What the record carries beside it (the body's hash,
 * its reading time, what was left out, the assets it uses) is kept here, by object, so entries
 * stay plain contract objects for themes.
 *
 * - `entryReadingMinutes` (`./kit`) reads `minutes` from a record and counts a full entry's body.
 * - A query on a field a record left out reads those entries' bodies (`queryBodies` in the
 *   source), within `BODY_CACHE_BYTES` and `BODY_READS_PER_REQUEST`; past either it fails with
 *   {@link IndexFieldMissingError} (`needsPerson: "index_field_missing"`, RFC-0059 decision 4).
 */
import type { ContentEntry } from "@cloudhal/core-contracts";
import type { EntryRecord } from "@cloudhal/core-ts";
import type { FieldEntryQuery } from "./entry-query.ts";

/** What an index record says about its entry beyond the entry itself. */
export interface RecordMeta {
  /** The full body's node hash (`nodes/<hash>.json`). */
  readonly hash: string;
  readonly minutes: number;
  /** Paths left out of the record: `fields.<key>`, or a top-level key. */
  readonly omitted: ReadonlySet<string>;
  /** Assets the entry uses, its body included (asset embargoes, RFC-0008 §7.2). */
  readonly assets: readonly string[];
}

const records = new WeakMap<ContentEntry, RecordMeta>();

/** The entry an index record lists, marked as a record. */
export function recordEntry(record: EntryRecord, hash: string): ContentEntry {
  const entry = record.entry;
  records.set(entry, {
    hash,
    minutes: record.minutes,
    omitted: new Set(record.omitted ?? []),
    assets: record.assets ?? [],
  });
  return entry;
}

/** What the index says about `entry`; undefined for a full entry (any source but a lazy one). */
export function recordOf(entry: ContentEntry): RecordMeta | undefined {
  return records.get(entry);
}

/** A query on a field the index left out, past what one request may read (RFC-0059 decision 4). */
export class IndexFieldMissingError extends Error {
  override readonly name = "IndexFieldMissingError";
  readonly needsPerson = "index_field_missing";
  readonly fields: readonly string[];

  constructor(fields: readonly string[], why: string) {
    super(
      `the site index leaves out ${fields.join(", ")} for some entries and reading their bodies would pass ${why}; list on a shorter field, or ask a person to raise the site's limits`,
    );
    this.fields = fields;
  }
}

/** The fields a query conditions or orders on (`ref.field` conditions name `ref`). */
export function queriedFields(q: FieldEntryQuery): string[] {
  const out = new Set<string>();
  for (const c of q.where ?? []) out.add(`fields.${c.field.split(".")[0]}`);
  if (q.orderBy) out.add(`fields.${q.orderBy.field}`);
  return [...out];
}

/** Records among `entries` that left out any of `paths`. */
export function recordsMissing(
  entries: readonly ContentEntry[],
  paths: readonly string[],
): ContentEntry[] {
  if (paths.length === 0) return [];
  return entries.filter((e) => {
    const meta = records.get(e);
    return meta !== undefined && paths.some((p) => meta.omitted.has(p));
  });
}
