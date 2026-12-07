import { afterAll } from "vitest";
import { migrations } from "../migrations/index.ts";
import { migrate } from "../src/migrate.ts";
import { D1Driver } from "../src/sql/d1.ts";
import {
  createMiniflareD1,
  describeAuditLiveConformance,
  describeSqlDriverConformance,
} from "../src/testing.ts";

let handle: Awaited<ReturnType<typeof createMiniflareD1>> | undefined;

describeSqlDriverConformance("Cloudflare D1 (Miniflare)", {
  async create() {
    handle ??= await createMiniflareD1();
    return new D1Driver(handle.db);
  },
  async dispose() {
    await handle?.dispose();
  },
});

// Its own instance: the suite above disposes its handle when it ends.
let migrated: Awaited<ReturnType<typeof createMiniflareD1>> | undefined;
afterAll(async () => {
  await migrated?.dispose();
});

describeAuditLiveConformance("Cloudflare D1 (Miniflare)", {
  async create() {
    migrated ??= await createMiniflareD1();
    const sql = new D1Driver(migrated.db);
    await migrate(sql, migrations);
    return sql;
  },
});
