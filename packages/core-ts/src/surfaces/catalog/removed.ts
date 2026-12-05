/**
 * RFC-0051 §1, §5: what left the catalog, and props that moved. A deprecated component or built-in
 * block stays valid through its window (`version.ts`), then lands in `REMOVED`; a prop renamed in a
 * new version lands in `RENAMED_PROPS`. `migrateSurface` (`../migrate.ts`) applies both at read
 * time to content stamped with an older version, so stored data keeps drawing without a write.
 * Both tables are empty in catalog 1.0. Data and pure functions only, Worker-safe.
 */

/** A component's or block's props as stored (never mutated by a migration). */
export type StoredProps = Readonly<Record<string, unknown>>;

export interface RemovedEntry {
  /** The removed primitive or built-in block type. */
  readonly name: string;
  /** The catalog version it is gone in (`<major>.<minor>`). */
  readonly removedIn: string;
  /** What to use instead; agents are told so, and repairs never guess another name for it. */
  readonly replacement?: string;
  /**
   * Turns one stored use into its replacement: pure, data in and data out, no `eval`. Without it a
   * stored use is dropped with reason `removed`.
   */
  readonly migrate?: (props: StoredProps) => {
    readonly component: string;
    readonly props: Record<string, unknown>;
  };
}

export interface RenamedProp {
  /** The primitive or built-in block type whose prop moved. */
  readonly component: string;
  readonly from: string;
  readonly to: string;
  /** The catalog version the new name ships in. */
  readonly renamedIn: string;
}

/** The migration tables; tests pass their own. */
export interface CatalogMigrations {
  readonly removed: readonly RemovedEntry[];
  readonly renamed: readonly RenamedProp[];
}

/** Removed components and built-in blocks, oldest first. Empty in catalog 1.0. */
export const REMOVED: readonly RemovedEntry[] = Object.freeze([]);

/** Renamed props, oldest first. Empty in catalog 1.0. */
export const RENAMED_PROPS: readonly RenamedProp[] = Object.freeze([]);

export const CATALOG_MIGRATIONS: CatalogMigrations = Object.freeze({
  removed: REMOVED,
  renamed: RENAMED_PROPS,
});

/** The `REMOVED` entry for `name`, if the catalog dropped it. */
export function removedEntry(
  name: string,
  tables: CatalogMigrations = CATALOG_MIGRATIONS,
): RemovedEntry | undefined {
  return tables.removed.find((r) => r.name === name);
}
