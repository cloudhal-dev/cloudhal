/** RFC-0051 §4: the broken-blocks routes and the deploy audit, on sqlite and Miniflare D1. */
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { createMiniflareD1, createTableReset, onMiniflare } from "@cloudhal/storage/testing";
import { describeBrokenBlocksApi } from "../src/testing-broken-blocks.ts";

describeBrokenBlocksApi("better-sqlite3", {
  async create() {
    const sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    return { sql, blobs: new MemoryBlobStore() };
  },
});

onMiniflare("Cloudflare D1 (Miniflare)", () => {
  let d1: Awaited<ReturnType<typeof createMiniflareD1>> | undefined;
  const reset = createTableReset();
  describeBrokenBlocksApi("Cloudflare D1 (Miniflare)", {
    async create() {
      d1 ??= await createMiniflareD1();
      const sql = new D1Driver(d1.db);
      await reset(sql, async () => {
        await migrate(sql, migrations);
      });
      return { sql, blobs: new MemoryBlobStore() };
    },
    async dispose() {
      await d1?.dispose();
    },
  });
});
