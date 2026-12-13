/**
 * Conformance for migration `0037_audit_live` (RFC-0058 phase A): the audit's node, `seq` and
 * `channel` columns and the `live_settings` table, on any `SqlDriver`. Plain SQL only: the
 * accessors (`AuditLog`, `LiveSettingsStore`) live in packages that depend on this one.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { SqlDriver } from "./types.ts";

export interface MigratedDriverFactory {
  /** A driver whose database has every migration applied. */
  create(): Promise<SqlDriver>;
}

const OLD_SHAPE =
  "INSERT INTO audit (at, actor_kind, actor_id, site_id, tool, decision) VALUES (?, 'agent', 'agent_a', ?, 'get_page', 'allow')";
const NEW_SHAPE =
  "INSERT INTO audit (at, actor_kind, actor_id, site_id, tool, decision, node_kind, node_id, seq, channel) VALUES (?, 'human', 'user_a', ?, ?, 'allow', ?, ?, ?, ?)";

export function describeAuditLiveConformance(label: string, factory: MigratedDriverFactory): void {
  describe(`0037_audit_live: ${label}`, () => {
    let sql: SqlDriver;
    beforeAll(async () => {
      sql = await factory.create();
    });

    it("an insert that names none of the new audit columns keeps them null", async () => {
      await sql.run(OLD_SHAPE, ["2026-12-07T10:00:00Z", "site_old"]);
      const row = await sql.get<Record<string, unknown>>(
        "SELECT node_kind, node_id, seq, channel FROM audit WHERE site_id = ?",
        ["site_old"],
      );
      expect(row).toEqual({ node_kind: null, node_id: null, seq: null, channel: null });
    });

    it("rows with a node, seq and channel read back, and the node finds them", async () => {
      const at = "2026-12-07T10:00:01Z";
      await sql.batch([
        { sql: NEW_SHAPE, params: [at, "site_n", "update_entry", "entry", "ent_1", 7, "mcp"] },
        { sql: NEW_SHAPE, params: [at, "site_n", "save_entry", "entry", "ent_1", null, "studio"] },
        { sql: NEW_SHAPE, params: [at, "site_n", "update_page", "page", "ent_1", null, "rest"] },
        { sql: NEW_SHAPE, params: [at, "site_m", "update_entry", "entry", "ent_1", null, "cli"] },
      ]);
      const rows = await sql.all<{ tool: string; seq: number | null; channel: string }>(
        "SELECT tool, seq, channel FROM audit WHERE site_id = ? AND node_kind = ? AND node_id = ? ORDER BY id DESC",
        ["site_n", "entry", "ent_1"],
      );
      expect(rows).toEqual([
        { tool: "save_entry", seq: null, channel: "studio" },
        { tool: "update_entry", seq: 7, channel: "mcp" },
      ]);
      const index = await sql.get<{ sql: string }>(
        "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'audit_node'",
      );
      expect(index?.sql).toContain("(site_id, node_kind, node_id, id)");
    });

    it("0048_audit_channel indexes a site's rows by channel, leaving out rows without one", async () => {
      const index = await sql.get<{ sql: string }>(
        "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'audit_channel'",
      );
      expect(index?.sql).toContain("(site_id, channel, id)");
      expect(index?.sql).toContain("WHERE channel IS NOT NULL");
    });

    it("live_settings holds one row per site, written by CAS on rev", async () => {
      const insert =
        "INSERT INTO live_settings (site_id, live, rev, updated_at, updated_by) VALUES (?, ?, 1, ?, ?) ON CONFLICT (site_id) DO NOTHING";
      const update =
        "UPDATE live_settings SET live = ?, rev = rev + 1, updated_at = ?, updated_by = ? WHERE site_id = ? AND rev = ?";
      const at = "2026-12-07T10:00:02Z";
      expect((await sql.run(insert, ["site_l", "presence", at, "user_a"])).changes).toBe(1);
      expect((await sql.run(insert, ["site_l", "off", at, "user_b"])).changes).toBe(0);
      expect((await sql.run(update, ["off", at, "user_a", "site_l", 1])).changes).toBe(1);
      expect((await sql.run(update, ["presence", at, "user_b", "site_l", 1])).changes).toBe(0);
      expect(
        await sql.get("SELECT live, rev, updated_by FROM live_settings WHERE site_id = ?", [
          "site_l",
        ]),
      ).toEqual({ live: "off", rev: 2, updated_by: "user_a" });
    });
  });
}
