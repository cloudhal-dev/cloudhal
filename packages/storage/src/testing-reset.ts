/**
 * Resetting a shared test database between tests (#814, #821): drop everything, empty the tables
 * and restore the migrations' rows, or restore a whole seeded state. Re-exported by `./testing.ts`.
 */
import {
  type BlobStore,
  type SqlDriver,
  type SqlStatement,
  type SqlValue,
  StorageError,
} from "./types.ts";

/**
 * Drops every user table so a shared database can be reused between tests. Foreign keys are
 * enforced (D1 cannot turn them off), so tables are dropped in rounds until none are left:
 * a table that still has dependants fails this round and succeeds once they are gone.
 */
export async function dropAllTables(driver: SqlDriver): Promise<void> {
  for (let round = 0; round < 20; round++) {
    // Virtual tables first: dropping one drops its shadow tables, never the other way round.
    const tables = await driver.all<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY sql LIKE 'CREATE VIRTUAL TABLE%' DESC",
    );
    if (tables.length === 0) return;
    let dropped = 0;
    for (const t of tables) {
      try {
        await driver.exec(`DROP TABLE IF EXISTS "${t.name}"`);
        dropped++;
      } catch {
        // referenced by another table; retry next round
      }
    }
    if (dropped === 0)
      throw new StorageError(
        `dropAllTables: could not drop ${tables.map((t) => t.name).join(", ")}`,
      );
  }
}

/** Resets a shared database to the state `init` leaves on an empty one. */
export type TableReset = (driver: SqlDriver, init: () => Promise<void>) => Promise<void>;

/**
 * The cheap reset between tests on a shared database. The first call drops every table, runs `init`
 * and records the rows the migrations seeded; later calls empty every table and put those rows back in
 * one atomic batch, keeping the schema and `_migrations`, so `init` is two queries instead of every
 * migration. On Miniflare D1 each round trip costs ~10 ms: drop + migrate is ~1 s per test and times
 * tests out on a loaded machine. FTS5 shadow tables are left to their virtual table. D1 refuses
 * `sqlite_sequence`, so AUTOINCREMENT counters keep counting across tests. When the cheap reset
 * fails (no schema yet on a database opened per test, or a test changed the schema), the full one
 * runs again. The tables to empty are read on each reset, so a table a store creates on first use
 * (`SqlBlobStore`'s) is emptied too.
 */
export function createTableReset(): TableReset {
  let seeded: { rows: SqlStatement[] } | undefined;
  const full = async (driver: SqlDriver, init: () => Promise<void>) => {
    await dropAllTables(driver);
    await init();
    seeded = await captureSeed(driver);
  };
  return async (driver, init) => {
    if (!seeded) return full(driver, init);
    try {
      // The tables now, not at capture: a store may create one on first use (`SqlBlobStore`).
      const tables = await listResetTables(driver);
      await driver.batch([
        { sql: "PRAGMA defer_foreign_keys = ON" },
        ...tables.map((t) => ({ sql: `DELETE FROM "${t}"` })),
        ...seeded.rows,
      ]);
      await init();
    } catch {
      // A fresh database (a factory that opens one per test), or a test that changed the schema:
      // the cheap reset does not fit, so take the full one (#814).
      await full(driver, init);
    }
  };
}

/** Every table a reset empties: not SQLite's, D1's, `_migrations` or an FTS5 shadow table. */
async function listResetTables(driver: SqlDriver): Promise<string[]> {
  const all = await driver.all<{ name: string; sql: string | null }>(
    "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> '_migrations'",
  );
  const virtual = all.filter((t) => t.sql?.startsWith("CREATE VIRTUAL TABLE")).map((t) => t.name);
  return all.map((t) => t.name).filter((name) => !virtual.some((v) => name.startsWith(`${v}_`)));
}

async function captureSeed(driver: SqlDriver): Promise<{ rows: SqlStatement[] }> {
  const rows: SqlStatement[] = [];
  for (const table of await listResetTables(driver)) {
    for (const row of await driver.all<Record<string, unknown>>(`SELECT * FROM "${table}"`)) {
      const columns = Object.keys(row);
      rows.push({
        sql: `INSERT INTO "${table}" (${columns.map((c) => `"${c}"`).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
        params: Object.values(row) as SqlValue[],
      });
    }
  }
  return { rows };
}

/** A database's rows and a blob store's objects, as a seeded test left them. */
interface SeededState<T> {
  rows: SqlStatement[];
  blobs: { key: string; data: Uint8Array; contentType?: string | undefined }[];
  value: T;
}

/**
 * Like `createTableReset`, for suites whose every test starts from the same seeded state (#821):
 * on Miniflare D1 a `seedStarterSite` per test is ~1–4 s of round trips. The first call drops every
 * table, runs `init` and `seed`, and records every row, every blob and `seed`'s answer. Later calls
 * empty the tables, put those rows back in one atomic batch, run `init`, put back the blobs the
 * store lacks (a fresh `MemoryBlobStore` per test; `SqlBlobStore`'s come back with the rows) and
 * answer a copy of the recorded value, so a test sees what the full seed would give it: the same
 * ids, revs and times. Only for a seed that is deterministic given the store's clock, and whose
 * answer is plain data. When the cheap path fails, the full one runs and records again.
 */
export function createSeededReset<T>(): (
  driver: SqlDriver,
  blobs: BlobStore,
  init: () => Promise<void>,
  seed: () => Promise<T>,
) => Promise<T> {
  let state: SeededState<T> | undefined;
  const full = async (
    driver: SqlDriver,
    blobs: BlobStore,
    init: () => Promise<void>,
    seed: () => Promise<T>,
  ) => {
    await dropAllTables(driver);
    await init();
    const value = await seed();
    state = { ...(await captureSeed(driver)), blobs: await captureBlobs(blobs), value };
    return structuredClone(value);
  };
  return async (driver, blobs, init, seed) => {
    if (!state) return full(driver, blobs, init, seed);
    try {
      const tables = await listResetTables(driver);
      await driver.batch([
        { sql: "PRAGMA defer_foreign_keys = ON" },
        ...tables.map((t) => ({ sql: `DELETE FROM "${t}"` })),
        ...state.rows,
      ]);
      await init();
      const have = new Set(await blobs.list());
      for (const blob of state.blobs)
        if (!have.has(blob.key))
          await blobs.put(
            blob.key,
            blob.data,
            blob.contentType ? { contentType: blob.contentType } : undefined,
          );
      return structuredClone(state.value);
    } catch {
      return full(driver, blobs, init, seed);
    }
  };
}

async function captureBlobs(blobs: BlobStore): Promise<SeededState<unknown>["blobs"]> {
  const out: SeededState<unknown>["blobs"] = [];
  for (const key of await blobs.list()) {
    const data = await blobs.get(key);
    if (!data) continue;
    const meta = await blobs.head(key);
    out.push({ key, data, contentType: meta?.contentType });
  }
  return out;
}
