/**
 * #309: several `migrate()` runs on one database at once (instances of a cluster starting
 * together, isolates of a Worker) converge. A run that loses the race for a migration sees the
 * peer's bookkeeping row and moves on; nothing is applied twice and nothing throws.
 */
import { describe, expect, it } from "vitest";
import { migrations } from "../migrations/index.ts";
import { appliedMigrations, migrate } from "../src/migrate.ts";
import { BetterSqlite3Driver } from "../src/sql/better-sqlite3.ts";
import { D1Driver } from "../src/sql/d1.ts";
import { createMiniflareD1 } from "../src/testing.ts";
import type { SqlDriver } from "../src/types.ts";

const backends = ["better-sqlite3", "D1 (Miniflare)"] as const;
type Backend = (typeof backends)[number];

/** One database on `backend`, and a way to close it. */
async function database(backend: Backend) {
  if (backend === "better-sqlite3") {
    const driver = await BetterSqlite3Driver.open(":memory:");
    return { driver: driver as SqlDriver, dispose: () => driver.close() };
  }
  const h = await createMiniflareD1();
  return { driver: new D1Driver(h.db) as SqlDriver, dispose: () => h.dispose() };
}

/**
 * `driver`, but every run's first read of `_migrations` waits until all `n` runs have read it:
 * they all start from the same applied set, the worst case of instances starting together.
 */
function racing(driver: SqlDriver, n: number): () => SqlDriver {
  let read = 0;
  let open: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  return () => {
    let first = true;
    return {
      name: driver.name,
      get: (sql, params) => driver.get(sql, params),
      run: (sql, params) => driver.run(sql, params),
      batch: (statements) => driver.batch(statements),
      exec: (sql) => driver.exec(sql),
      close: () => Promise.resolve(),
      async all(sql, params) {
        const rows = await driver.all(sql, params);
        if (first && sql.includes("_migrations")) {
          first = false;
          read += 1;
          if (read === n) open();
          await gate;
        }
        return rows as never;
      },
    } satisfies SqlDriver;
  };
}

const names = migrations.map((m) => m.name).sort();

/** Migrations that are not idempotent on their own: re-running one would fail or double a row. */
const counting = [
  { name: "0001_table", sql: "CREATE TABLE counter (x INTEGER NOT NULL);" },
  { name: "0002_row", sql: "INSERT INTO counter (x) VALUES (1);" },
  { name: "0003_column", sql: "ALTER TABLE counter ADD COLUMN y INTEGER;" },
];

describe("migrate: concurrent runs on one database (#309)", () => {
  for (const backend of backends)
    it(`three runs that read the same empty state all finish, each migration applied once (${backend})`, async () => {
      const db = await database(backend);
      try {
        const instance = racing(db.driver, 3);
        const runs = await Promise.all([1, 2, 3].map(() => migrate(instance(), migrations)));
        // Every migration was applied by exactly one run; the others saw it done and moved on.
        expect(runs.flatMap((r) => r.applied).sort()).toEqual(names);
        expect(runs.some((r) => r.applied.length < names.length)).toBe(true);
        expect(await appliedMigrations(db.driver)).toEqual(names);
        // A later start sees everything applied.
        expect((await migrate(db.driver, migrations)).applied).toEqual([]);
      } finally {
        await db.dispose();
      }
    });

  for (const backend of backends)
    it(`a migration applied before or by a peer is never run again (${backend})`, async () => {
      const db = await database(backend);
      try {
        const instance = racing(db.driver, 4);
        const runs = await Promise.all([1, 2, 3, 4].map(() => migrate(instance(), counting)));
        expect(runs.flatMap((r) => r.applied).sort()).toEqual(counting.map((m) => m.name));
        expect(await db.driver.all("SELECT x, y FROM counter")).toEqual([{ x: 1, y: null }]);
        expect((await migrate(db.driver, counting)).applied).toEqual([]);
        expect(await db.driver.all("SELECT x FROM counter")).toEqual([{ x: 1 }]);
      } finally {
        await db.dispose();
      }
    });

  it("a migration that fails on its own still throws while a peer applies the others", async () => {
    const db = await database("better-sqlite3");
    try {
      const bad = { name: "0004_bad", sql: "CREATE TABLE ok (x);\nCREATE TABLE ok (x);" };
      const instance = racing(db.driver, 2);
      const runs = await Promise.allSettled([
        migrate(instance(), [...counting, bad]),
        migrate(instance(), [...counting, bad]),
      ]);
      for (const run of runs) {
        expect(run.status).toBe("rejected");
        expect(String((run as PromiseRejectedResult).reason)).toMatch(/0004_bad/);
      }
      expect(await appliedMigrations(db.driver)).toEqual(counting.map((m) => m.name));
    } finally {
      await db.dispose();
    }
  });
});
