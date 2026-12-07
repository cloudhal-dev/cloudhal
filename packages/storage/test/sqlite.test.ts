import { migrations } from "../migrations/index.ts";
import { migrate } from "../src/migrate.ts";
import { BetterSqlite3Driver } from "../src/sql/better-sqlite3.ts";
import { describeAuditLiveConformance, describeSqlDriverConformance } from "../src/testing.ts";

describeSqlDriverConformance("better-sqlite3 (:memory:)", {
  create: () => BetterSqlite3Driver.open(":memory:"),
});

describeAuditLiveConformance("better-sqlite3 (:memory:)", {
  async create() {
    const sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    return sql;
  },
});
