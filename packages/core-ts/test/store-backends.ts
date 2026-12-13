/**
 * The backends `store*.test.ts` run the store's suites on (#814): one helper, so the slow Miniflare
 * halves can be split over several test files, which Vitest runs in parallel workers.
 */
import { MemoryBlobStore, SqlBlobStore } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { createMiniflareD1, createMiniflareDoSqlite } from "@cloudhal/storage/testing";
import type { StoreFactory } from "../src/testing.ts";

export const SQLITE_LABEL = "better-sqlite3 + memory blobs";
export const D1_LABEL = "Cloudflare D1 (Miniflare) + memory blobs";
export const DO_LABEL = "Durable Object SQLite (Miniflare) + sql blobs";

export function sqliteBackend(): StoreFactory {
  return {
    create: async () => ({
      sql: await BetterSqlite3Driver.open(":memory:"),
      blobs: new MemoryBlobStore(),
    }),
  };
}

/** One Miniflare D1 per test file, shared by its suites and disposed by the last one. */
export function d1Backend(): StoreFactory {
  let d1: Awaited<ReturnType<typeof createMiniflareD1>> | undefined;
  return {
    async create() {
      d1 ??= await createMiniflareD1();
      return { sql: new D1Driver(d1.db), blobs: new MemoryBlobStore() };
    },
    async dispose() {
      await d1?.dispose();
      d1 = undefined;
    },
  };
}

/** RFC-0036: the playground's backend. Blobs live in the same Durable Object database. */
export function durableObjectBackend(): StoreFactory {
  let doSqlite: Awaited<ReturnType<typeof createMiniflareDoSqlite>> | undefined;
  return {
    async create() {
      doSqlite ??= await createMiniflareDoSqlite();
      const sql = doSqlite.driver("store");
      return { sql, blobs: new SqlBlobStore(sql) };
    },
    async dispose() {
      await doSqlite?.dispose();
      doSqlite = undefined;
    },
  };
}
