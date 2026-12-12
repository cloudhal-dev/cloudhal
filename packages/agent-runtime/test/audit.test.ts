import { LiveFrameSchema } from "@cloudhal/core-contracts";
import { migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import { AUDIT_CHANNELS, AuditLog } from "../src/audit.ts";

describe("AuditLog", () => {
  it("records and lists decisions newest first", async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    const log = new AuditLog(sql);
    const actor = { kind: "agent" as const, id: "agent_test00001" };
    await log.record({
      at: "2026-10-08T10:00:00Z",
      actor,
      siteId: "site_a",
      tool: "get_page",
      decision: "allow",
      outcome: "ok",
      durationMs: 3,
    });
    await log.record({
      at: "2026-10-08T10:00:01Z",
      actor,
      siteId: "site_a",
      tool: "publish",
      decision: "approval-required",
      reason: "publish is destructive",
      input: { snapshotId: "snap_1" },
      outcome: "pending",
    });
    const rows = await log.list({ siteId: "site_a" });
    expect(rows.map((r) => r.tool)).toEqual(["publish", "get_page"]);
    expect(rows[0]?.input).toEqual({ snapshotId: "snap_1" });
    expect((await log.list({ actorId: "nobody" })).length).toBe(0);
    await sql.close();
  });

  it("records the node, seq and channel; a log's channel fills rows that name none (RFC-0058)", async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    const log = new AuditLog(sql);
    const actor = { kind: "human" as const, id: "user_test00001" };
    const node = { kind: "entry" as const, id: "ent_1" };
    const row = { actor, siteId: "site_a", decision: "allow" as const, outcome: "ok" as const };
    await log.record({ ...row, at: "2026-12-07T10:00:00Z", tool: "old_row" });
    await log
      .withChannel("studio")
      .record({ ...row, at: "2026-12-07T10:00:01Z", tool: "save", node });
    await log
      .withChannel("studio")
      .record({ ...row, at: "2026-12-07T10:00:02Z", tool: "edit", node, seq: 4, channel: "mcp" });
    await log.record({
      ...row,
      at: "2026-12-07T10:00:03Z",
      tool: "other",
      node: { kind: "page", id: "ent_1" },
    });
    const rows = await log.list({ siteId: "site_a", node });
    expect(rows.map((r) => [r.tool, r.channel, r.seq])).toEqual([
      ["edit", "mcp", 4],
      ["save", "studio", undefined],
    ]);
    expect(rows[0]?.node).toEqual(node);
    const old = (await log.list({ siteId: "site_a", tool: "old_row" }))[0];
    expect(old && ("node" in old || "channel" in old || "seq" in old)).toBe(false);
    expect((await log.list({ siteId: "site_a", channel: "studio" })).map((r) => r.tool)).toEqual([
      "save",
    ]);
    // a batch statement through the log carries its channel too
    const { sql: text, params } = log
      .withChannel("rest")
      .statementOf({ ...row, at: "x", tool: "t" });
    expect(text).toContain("channel");
    expect(params.at(-1)).toBe("rest");
    await sql.close();
  });
});

describe("AUDIT_CHANNELS", () => {
  it("lists exactly the contract's AuditChannel enum, in order (RFC-0061 §4)", () => {
    expect([...AUDIT_CHANNELS]).toEqual(LiveFrameSchema.$defs.AuditChannel.enum);
  });
});
