/** #324: graph writes across a D1 move, on SQLite and Miniflare D1. */
import { MemoryBlobStore } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { createMiniflareD1, onMiniflare } from "@cloudhal/storage/testing";
import { handoffSuite } from "../src/testing-handoff.ts";

handoffSuite("better-sqlite3", {
  create: async () => ({
    sql: await BetterSqlite3Driver.open(":memory:"),
    blobs: new MemoryBlobStore(),
  }),
});

onMiniflare("Cloudflare D1 (Miniflare)", () => {
  let d1: Awaited<ReturnType<typeof createMiniflareD1>> | undefined;
  handoffSuite("Cloudflare D1 (Miniflare)", {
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
