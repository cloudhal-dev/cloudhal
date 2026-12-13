/** RFC-0051 phase D2: the catalog write rules and bundle asserts, on sqlite and Miniflare D1. */
import { MemoryBlobStore } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { createMiniflareD1, onMiniflare } from "@cloudhal/storage/testing";
import { catalogSuite } from "../src/testing-catalog.ts";

catalogSuite("better-sqlite3 + memory blobs", {
  create: async () => ({
    sql: await BetterSqlite3Driver.open(":memory:"),
    blobs: new MemoryBlobStore(),
  }),
});

onMiniflare("Cloudflare D1 (Miniflare) + memory blobs", () => {
  let d1: Awaited<ReturnType<typeof createMiniflareD1>> | undefined;
  catalogSuite("Cloudflare D1 (Miniflare) + memory blobs", {
    async create() {
      d1 ??= await createMiniflareD1();
      return { sql: new D1Driver(d1.db), blobs: new MemoryBlobStore() };
    },
    async dispose() {
      await d1?.dispose();
      d1 = undefined;
    },
  });
});
