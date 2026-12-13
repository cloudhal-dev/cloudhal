import { migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import { type AuditListFilter, auditListQuery, isAuditChannel } from "../src/audit.ts";

/** SQLite's plan for the exact SELECT `AuditLog.list` runs for `filter`, one line per step. */
async function planOf(sql: BetterSqlite3Driver, filter: AuditListFilter): Promise<string> {
  const query = auditListQuery(filter);
  const rows = await sql.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${query.sql}`, query.params);
  return rows.map((r) => r.detail).join("\n");
}

describe("auditListQuery: the channel filter (RFC-0061 §4, migration 0048)", () => {
  it("a site's rows through one channel use audit_channel, newest first without a sort", async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    const plan = await planOf(sql, { siteId: "site_a", channel: "studio", limit: 50 });
    expect(plan).toContain("USING INDEX audit_channel (site_id=? AND channel=?)");
    expect(plan).not.toContain("TEMP B-TREE");
    const paged = await planOf(sql, { siteId: "site_a", channel: "mcp", before: 900, limit: 50 });
    expect(paged).toContain("USING INDEX audit_channel (site_id=? AND channel=? AND id<?)");
    const deployment = await planOf(sql, { deployment: true, channel: "cli", limit: 50 });
    expect(deployment).toContain("USING INDEX audit_channel (site_id=? AND channel=?)");
    await sql.close();
  });

  it("names the column and keeps the parameters in the order of the text", () => {
    expect(auditListQuery({ siteId: "site_a", channel: "rest", before: 7, limit: 5 })).toEqual({
      sql: "SELECT * FROM audit WHERE id < ? AND site_id = ? AND channel = ? ORDER BY id DESC LIMIT ?",
      params: [7, "site_a", "rest", 5],
    });
  });

  it("isAuditChannel accepts the enum's values only", () => {
    expect(["studio", "rest", "mcp", "schedule", "cli"].every(isAuditChannel)).toBe(true);
    expect(["", "Studio", "none", "null", undefined, 1].some(isAuditChannel)).toBe(false);
  });
});
