import { describe, expect, it } from "vitest";
import { migrations } from "../migrations/index.ts";
import { appliedMigrations, migrate, splitStatements } from "../src/migrate.ts";
import { BetterSqlite3Driver } from "../src/sql/better-sqlite3.ts";
import { D1Driver } from "../src/sql/d1.ts";
import { createMiniflareD1 } from "../src/testing.ts";

describe("splitStatements", () => {
  it("splits on end-of-line semicolons and drops comments", () => {
    expect(splitStatements("-- c\nCREATE TABLE a (x);\n\nCREATE TABLE b (y);")).toEqual([
      "CREATE TABLE a (x)",
      "CREATE TABLE b (y)",
    ]);
  });
});

describe("migration 0036_forms", () => {
  it("heals a database that ran main's first 0036 (#470, never released)", async () => {
    const driver = await BetterSqlite3Driver.open(":memory:");
    const before = migrations.filter((m) => m.name < "0036");
    await migrate(driver, before);
    await migrate(driver, [
      {
        name: "0036_form_submissions",
        sql: "CREATE TABLE form_settings (site_id TEXT PRIMARY KEY, daily_cap INTEGER NOT NULL);\nCREATE TABLE form_secrets (site_id TEXT NOT NULL);\nCREATE TABLE form_submissions (id TEXT PRIMARY KEY);\nCREATE TABLE form_salts (month TEXT PRIMARY KEY);",
      },
    ]);
    await migrate(driver, migrations);
    const tables = await driver.all<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'form_%' ORDER BY name",
    );
    expect(tables.map((t) => t.name)).toEqual(["form_secrets", "form_settings"]);
    const cols = await driver.all<{ name: string }>(
      "SELECT name FROM pragma_table_info('form_settings')",
    );
    expect(cols.map((c) => c.name)).toContain("destinations");
    expect(cols.map((c) => c.name)).not.toContain("daily_cap");
  });
});

describe("migrate", () => {
  it("applies the Cloudhal schema on better-sqlite3, idempotently", async () => {
    const driver = await BetterSqlite3Driver.open(":memory:");
    expect((await migrate(driver, migrations)).applied).toEqual([
      "0001_init",
      "0002_auth",
      "0003_agent",
      "0004_audit_actor_name",
      "0005_auth_rate_limit",
      "0006_approvals",
      "0007_audit_mode",
      "0008_policy_detail",
      "0009_audit_elevation",
      "0010_approval_result",
      "0011_op_guards",
      "0012_roles",
      "0013_media",
      "0014_analytics",
      "0015_analytics_privacy_signal",
      "0016_comments",
      "0017_schedules",
      "0018_query_indexes",
      "0019_body_proposals",
      "0020_ai",
      "0021_search",
      "0022_search_kinds",
      "0023_search_usage",
      "0024_search_quota",
      "0025_translation_groups",
      "0026_search_cjk",
      "0027_multi_site",
      "0028_site_members",
      "0029_entry_list_values",
      "0030_rate_limits",
      "0031_oauth",
      "0032_oauth_client_kind_index",
      "0033_entry_refs",
      "0034_entry_refs_state",
      "0035_agent_uploads",
      "0036_forms",
      "0037_audit_live",
      "0038_session_runs",
      "0039_live_landings",
      "0040_page_proposals",
      "0041_node_history",
      "0042_snapshot_columns",
      "0043_snapshot_trees",
      "0044_snapshot_hash_bytes",
      "0045_schedule_runs_parent",
      "0046_bucket_blobs",
      "0047_gc",
      "0048_audit_channel",
      "0049_snapshot_inline_nodes",
      "0050_drop_snapshot_blobs",
      "0051_passkeys",
      "0052_gc_moves",
      "0053_snapshot_squash",
      "0054_site_dirty",
      "0055_snapshot_recorder",
      "0056_site_imports",
      "0057_export_grants",
    ]);
    expect((await migrate(driver, migrations)).applied).toEqual([]);
    expect(await appliedMigrations(driver)).toEqual([
      "0001_init",
      "0002_auth",
      "0003_agent",
      "0004_audit_actor_name",
      "0005_auth_rate_limit",
      "0006_approvals",
      "0007_audit_mode",
      "0008_policy_detail",
      "0009_audit_elevation",
      "0010_approval_result",
      "0011_op_guards",
      "0012_roles",
      "0013_media",
      "0014_analytics",
      "0015_analytics_privacy_signal",
      "0016_comments",
      "0017_schedules",
      "0018_query_indexes",
      "0019_body_proposals",
      "0020_ai",
      "0021_search",
      "0022_search_kinds",
      "0023_search_usage",
      "0024_search_quota",
      "0025_translation_groups",
      "0026_search_cjk",
      "0027_multi_site",
      "0028_site_members",
      "0029_entry_list_values",
      "0030_rate_limits",
      "0031_oauth",
      "0032_oauth_client_kind_index",
      "0033_entry_refs",
      "0034_entry_refs_state",
      "0035_agent_uploads",
      "0036_forms",
      "0037_audit_live",
      "0038_session_runs",
      "0039_live_landings",
      "0040_page_proposals",
      "0041_node_history",
      "0042_snapshot_columns",
      "0043_snapshot_trees",
      "0044_snapshot_hash_bytes",
      "0045_schedule_runs_parent",
      "0046_bucket_blobs",
      "0047_gc",
      "0048_audit_channel",
      "0049_snapshot_inline_nodes",
      "0050_drop_snapshot_blobs",
      "0051_passkeys",
      "0052_gc_moves",
      "0053_snapshot_squash",
      "0054_site_dirty",
      "0055_snapshot_recorder",
      "0056_site_imports",
      "0057_export_grants",
    ]);
    const tables = await driver.all<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    );
    expect(tables.map((t) => t.name)).toEqual([
      "_migrations",
      "account",
      "agent_grants",
      "agent_owner",
      "ai_settings",
      "ai_usage",
      "analytics_daily",
      "analytics_events",
      "analytics_query_budget",
      "analytics_rollup_runs",
      "analytics_salts",
      "analytics_settings",
      "apikey",
      "approvals",
      "asset_refs",
      "audit",
      "automations",
      "body_proposals",
      "bucket_blobs",
      "cache_purge_log",
      "comment_bans",
      "comment_events",
      "comment_purge_queue",
      "comment_reports",
      "comment_salts",
      "comment_secrets",
      "comment_settings",
      "comment_threads",
      "commenter_emails",
      "comments",
      "entry_list_state",
      "entry_list_values",
      "entry_refs",
      "entry_refs_state",
      "export_grants",
      "form_secrets",
      "form_settings",
      "gc_moves",
      "gc_objects",
      "gc_state",
      "invitation",
      "jwks",
      "live_settings",
      "media_blobs",
      "media_uploads",
      "member",
      "node_history",
      "nodes",
      "oauthAccessToken",
      "oauthClient",
      "oauthClientAssertion",
      "oauthClientResource",
      "oauthConsent",
      "oauthRefreshToken",
      "oauthResource",
      "op_guards",
      "organization",
      "page_proposals",
      "passkey",
      "password_reset",
      "projects",
      "rateLimit",
      "rate_limits",
      "release_items",
      "releases",
      "schedule_runs",
      "schedule_settings",
      "scheduler_heartbeat",
      "search_index",
      "search_index_cjk",
      "search_index_cjk_config",
      "search_index_cjk_content",
      "search_index_cjk_data",
      "search_index_cjk_docsize",
      "search_index_cjk_idx",
      "search_index_config",
      "search_index_content",
      "search_index_data",
      "search_index_docsize",
      "search_index_idx",
      "search_links",
      "search_quota",
      "search_state",
      "session",
      "site_dirty",
      "site_hosts",
      "site_import_bodies",
      "site_import_nodes",
      "site_imports",
      "site_members",
      "site_workers",
      "snapshot_buckets",
      "snapshot_hash_bytes",
      "snapshot_recorder",
      "snapshots",
      "system_jobs",
      "user",
      "verification",
    ]);
    await driver.close();
  });

  it("applies the Cloudhal schema on D1 (Miniflare)", async () => {
    const h = await createMiniflareD1();
    const driver = new D1Driver(h.db);
    expect((await migrate(driver, migrations)).applied).toEqual([
      "0001_init",
      "0002_auth",
      "0003_agent",
      "0004_audit_actor_name",
      "0005_auth_rate_limit",
      "0006_approvals",
      "0007_audit_mode",
      "0008_policy_detail",
      "0009_audit_elevation",
      "0010_approval_result",
      "0011_op_guards",
      "0012_roles",
      "0013_media",
      "0014_analytics",
      "0015_analytics_privacy_signal",
      "0016_comments",
      "0017_schedules",
      "0018_query_indexes",
      "0019_body_proposals",
      "0020_ai",
      "0021_search",
      "0022_search_kinds",
      "0023_search_usage",
      "0024_search_quota",
      "0025_translation_groups",
      "0026_search_cjk",
      "0027_multi_site",
      "0028_site_members",
      "0029_entry_list_values",
      "0030_rate_limits",
      "0031_oauth",
      "0032_oauth_client_kind_index",
      "0033_entry_refs",
      "0034_entry_refs_state",
      "0035_agent_uploads",
      "0036_forms",
      "0037_audit_live",
      "0038_session_runs",
      "0039_live_landings",
      "0040_page_proposals",
      "0041_node_history",
      "0042_snapshot_columns",
      "0043_snapshot_trees",
      "0044_snapshot_hash_bytes",
      "0045_schedule_runs_parent",
      "0046_bucket_blobs",
      "0047_gc",
      "0048_audit_channel",
      "0049_snapshot_inline_nodes",
      "0050_drop_snapshot_blobs",
      "0051_passkeys",
      "0052_gc_moves",
      "0053_snapshot_squash",
      "0054_site_dirty",
      "0055_snapshot_recorder",
      "0056_site_imports",
      "0057_export_grants",
    ]);
    expect(await appliedMigrations(driver)).toEqual([
      "0001_init",
      "0002_auth",
      "0003_agent",
      "0004_audit_actor_name",
      "0005_auth_rate_limit",
      "0006_approvals",
      "0007_audit_mode",
      "0008_policy_detail",
      "0009_audit_elevation",
      "0010_approval_result",
      "0011_op_guards",
      "0012_roles",
      "0013_media",
      "0014_analytics",
      "0015_analytics_privacy_signal",
      "0016_comments",
      "0017_schedules",
      "0018_query_indexes",
      "0019_body_proposals",
      "0020_ai",
      "0021_search",
      "0022_search_kinds",
      "0023_search_usage",
      "0024_search_quota",
      "0025_translation_groups",
      "0026_search_cjk",
      "0027_multi_site",
      "0028_site_members",
      "0029_entry_list_values",
      "0030_rate_limits",
      "0031_oauth",
      "0032_oauth_client_kind_index",
      "0033_entry_refs",
      "0034_entry_refs_state",
      "0035_agent_uploads",
      "0036_forms",
      "0037_audit_live",
      "0038_session_runs",
      "0039_live_landings",
      "0040_page_proposals",
      "0041_node_history",
      "0042_snapshot_columns",
      "0043_snapshot_trees",
      "0044_snapshot_hash_bytes",
      "0045_schedule_runs_parent",
      "0046_bucket_blobs",
      "0047_gc",
      "0048_audit_channel",
      "0049_snapshot_inline_nodes",
      "0050_drop_snapshot_blobs",
      "0051_passkeys",
      "0052_gc_moves",
      "0053_snapshot_squash",
      "0054_site_dirty",
      "0055_snapshot_recorder",
      "0056_site_imports",
      "0057_export_grants",
    ]);
    await h.dispose();
  });

  it("a failing migration leaves earlier ones applied and itself unapplied", async () => {
    const driver = await BetterSqlite3Driver.open(":memory:");
    const bad = { name: "0099_bad", sql: "CREATE TABLE ok (x);\nCREATE TABLE ok (x);" };
    await expect(migrate(driver, [...migrations, bad])).rejects.toThrow(/0099_bad/);
    expect(await appliedMigrations(driver)).toEqual([
      "0001_init",
      "0002_auth",
      "0003_agent",
      "0004_audit_actor_name",
      "0005_auth_rate_limit",
      "0006_approvals",
      "0007_audit_mode",
      "0008_policy_detail",
      "0009_audit_elevation",
      "0010_approval_result",
      "0011_op_guards",
      "0012_roles",
      "0013_media",
      "0014_analytics",
      "0015_analytics_privacy_signal",
      "0016_comments",
      "0017_schedules",
      "0018_query_indexes",
      "0019_body_proposals",
      "0020_ai",
      "0021_search",
      "0022_search_kinds",
      "0023_search_usage",
      "0024_search_quota",
      "0025_translation_groups",
      "0026_search_cjk",
      "0027_multi_site",
      "0028_site_members",
      "0029_entry_list_values",
      "0030_rate_limits",
      "0031_oauth",
      "0032_oauth_client_kind_index",
      "0033_entry_refs",
      "0034_entry_refs_state",
      "0035_agent_uploads",
      "0036_forms",
      "0037_audit_live",
      "0038_session_runs",
      "0039_live_landings",
      "0040_page_proposals",
      "0041_node_history",
      "0042_snapshot_columns",
      "0043_snapshot_trees",
      "0044_snapshot_hash_bytes",
      "0045_schedule_runs_parent",
      "0046_bucket_blobs",
      "0047_gc",
      "0048_audit_channel",
      "0049_snapshot_inline_nodes",
      "0050_drop_snapshot_blobs",
      "0051_passkeys",
      "0052_gc_moves",
      "0053_snapshot_squash",
      "0054_site_dirty",
      "0055_snapshot_recorder",
      "0056_site_imports",
      "0057_export_grants",
    ]);
    const ok = await driver.get("SELECT name FROM sqlite_master WHERE name = 'ok'");
    expect(ok).toBeUndefined();
    await driver.close();
  });
});

describe("0012_roles: existing users become members (RFC-0005 §11)", () => {
  const before = migrations.filter((m) => m.name < "0012_roles");
  const roles = migrations.filter((m) => m.name === "0012_roles");
  const user = (id: string, createdAt: string) => ({
    sql: `INSERT INTO "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt") VALUES (?, ?, ?, 0, ?, ?)`,
    params: [id, id, `${id}@example.com`, createdAt, createdAt],
  });
  const site = {
    sql: "INSERT INTO nodes (id, site_id, kind, key, rev, hash, body, created_at, updated_at) VALUES ('site_mig000001', 'site_mig000001', 'site', 'site', 0, 'h', ?, 't', 't')",
    params: [JSON.stringify({ id: "site_mig000001", name: "The Daily" })],
  };

  for (const backend of ["better-sqlite3", "D1 (Miniflare)"] as const)
    it(`the earliest user is the Owner, others Administrators; one Owner is enforced (${backend})`, async () => {
      const h = backend === "D1 (Miniflare)" ? await createMiniflareD1() : undefined;
      const driver = h ? new D1Driver(h.db) : await BetterSqlite3Driver.open(":memory:");
      await migrate(driver, before);
      await driver.batch([
        site,
        user("userBBBBBB", "2026-01-02T00:00:00.000Z"),
        user("userAAAAAA", "2026-01-01T00:00:00.000Z"),
        user("userCCCCCC", "2026-01-02T00:00:00.000Z"),
        {
          sql: `INSERT INTO "apikey" ("id", "configId", "referenceId", "key", "createdAt", "updatedAt") VALUES ('KeyIdAlnum0001', 'default', 'userBBBBBB', 'hashed', 't', 't')`,
        },
      ]);
      await migrate(driver, roles);
      const org = await driver.get<{ name: string; slug: string }>(
        `SELECT name, slug FROM "organization" WHERE id = 'deployment'`,
      );
      expect(org).toEqual({ name: "The Daily", slug: "deployment" });
      const members = await driver.all<{ userId: string; role: string }>(
        `SELECT "userId", "role" FROM "member" WHERE "organizationId" = 'deployment' ORDER BY "userId"`,
      );
      expect(members).toEqual([
        { userId: "userAAAAAA", role: "owner" },
        { userId: "userBBBBBB", role: "administrator" },
        { userId: "userCCCCCC", role: "administrator" },
      ]);
      expect(
        await driver.get(
          `SELECT agent_id, user_id FROM agent_owner WHERE key_id = 'KeyIdAlnum0001'`,
        ),
      ).toEqual({ agent_id: "agent_KeyIdAlnum0001", user_id: "userBBBBBB" });
      // a second Owner (I2) or a second membership is refused by the database itself
      await expect(
        driver.run(`UPDATE "member" SET "role" = 'owner' WHERE "userId" = 'userBBBBBB'`),
      ).rejects.toThrow();
      await expect(
        driver.run(
          `INSERT INTO "member" ("id", "organizationId", "userId", "role", "createdAt") VALUES ('x', 'deployment', 'userCCCCCC', 'editor', 't')`,
        ),
      ).rejects.toThrow();
      await (h ? h.dispose() : driver.close());
    });
});

describe("0031_oauth: the authorization server's tables (RFC-0044 §7)", () => {
  const before = migrations.filter((m) => m.name < "0031_oauth");
  const oauth = migrations.filter((m) => m.name === "0031_oauth");
  for (const backend of ["better-sqlite3", "D1 (Miniflare)"] as const)
    it(`applies on a database at 0030, and agent_grants is one row per member and client (${backend})`, async () => {
      const h = backend === "D1 (Miniflare)" ? await createMiniflareD1() : undefined;
      const driver = h ? new D1Driver(h.db) : await BetterSqlite3Driver.open(":memory:");
      await migrate(driver, before);
      expect((await migrate(driver, oauth)).applied).toEqual(["0031_oauth"]);
      const tables = await driver.all<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND (name LIKE 'oauth%' OR name IN ('jwks', 'agent_grants')) ORDER BY name",
      );
      expect(tables.map((t) => t.name)).toEqual([
        "agent_grants",
        "jwks",
        "oauthAccessToken",
        "oauthClient",
        "oauthClientAssertion",
        "oauthClientResource",
        "oauthConsent",
        "oauthRefreshToken",
        "oauthResource",
      ]);
      const grant = (id: string, user: string, client: string) => ({
        sql: "INSERT INTO agent_grants (id, user_id, client_id, client_name, scopes, mode, created_at) VALUES (?, ?, ?, 'Claude', '[]', 'edits', 't')",
        params: [id, user, client],
      });
      await driver.batch([
        grant("g1", "u1", "c1"),
        grant("g2", "u1", "c2"),
        grant("g3", "u2", "c1"),
      ]);
      await expect(driver.batch([grant("g4", "u1", "c1")])).rejects.toThrow();
      const index = await driver.get<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'agent_grants_user'",
      );
      expect(index?.name).toBe("agent_grants_user");
      const family = await driver.get<{ sql: string }>(
        "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'oauthRefreshToken_family_idx'",
      );
      expect(family?.sql).toContain('("authorizationCodeId", "createdAt")');
      await (h ? h.dispose() : driver.close());
    });
});

describe("0032_oauth_client_kind_index (RFC-0044 §3, review of #178)", () => {
  it("indexes document clients by kind and validation time, so the cap count reads the index", async () => {
    const driver = await BetterSqlite3Driver.open(":memory:");
    await migrate(driver, migrations);
    const plan = await driver.all<{ detail: string }>(
      `EXPLAIN QUERY PLAN SELECT COUNT(*) FROM "oauthClient" WHERE "clientDiscoveryId" = 'cimd'`,
    );
    expect(plan.map((p) => p.detail).join(" ")).toContain(
      "oauthClient_clientDiscoveryId_updatedAt_idx",
    );
    await driver.close();
  });
});

describe("0035_agent_uploads (RFC-0048 §6)", () => {
  const before = migrations.filter((m) => m.name < "0035_agent_uploads");
  for (const backend of ["better-sqlite3", "D1 (Miniflare)"] as const)
    it(`existing tickets become Studio rows with no attempts (${backend})`, async () => {
      const h = backend === "D1 (Miniflare)" ? await createMiniflareD1() : undefined;
      const driver = h ? new D1Driver(h.db) : await BetterSqlite3Driver.open(":memory:");
      await migrate(driver, before);
      await driver.run(
        "INSERT INTO media_uploads (id, site_id, actor_kind, actor_id, sha256, bytes, media_type, options, state, expires_at, created_at) VALUES ('upl_mig0000001', 'site_mig000001', 'human', 'user_x', NULL, 10, 'image/png', '{}', 'open', 't1', 't0')",
      );
      await migrate(driver, migrations);
      const row = await driver.get<Record<string, unknown>>(
        "SELECT purpose, attempts, complete_by, received, asset_id FROM media_uploads WHERE id = 'upl_mig0000001'",
      );
      expect(row).toEqual({
        purpose: "studio",
        attempts: 0,
        complete_by: null,
        received: null,
        asset_id: null,
      });
      const plan = await driver.all<{ detail: string }>(
        "EXPLAIN QUERY PLAN SELECT count(*) FROM media_uploads WHERE site_id = 'site_mig000001' AND state = 'open'",
      );
      if (!h) expect(plan.map((p) => p.detail).join(" ")).toContain("media_uploads_site_open");
      await driver.close();
      await h?.dispose();
    });
});

describe("0046_bucket_blobs (RFC-0059 §4.2, #763)", () => {
  it("leaves existing bucket records unrecorded and indexes them for the backfill", async () => {
    const driver = await BetterSqlite3Driver.open(":memory:");
    await migrate(
      driver,
      migrations.filter((m) => m.name < "0046_bucket_blobs"),
    );
    await driver.run(
      "INSERT INTO snapshot_buckets (site_id, hash, body, refs, bytes, created_at) VALUES ('site_mig000001', 'h1', '{\"v\":1,\"refs\":[]}', 0, 0, 't')",
    );
    await migrate(driver, migrations);
    expect(
      await driver.get("SELECT blobs FROM snapshot_buckets WHERE site_id = 'site_mig000001'"),
    ).toEqual({ blobs: null });
    const plan = await driver.all<{ detail: string }>(
      "EXPLAIN QUERY PLAN SELECT hash FROM snapshot_buckets WHERE site_id = 'site_mig000001' AND blobs IS NULL",
    );
    expect(plan.map((p) => p.detail).join(" ")).toContain("snapshot_buckets_unblobbed");
    await driver.run(
      "INSERT INTO bucket_blobs (site_id, bucket_hash, asset_id, sha256) VALUES ('site_mig000001', 'h1', 'asset_1', 'aa')",
    );
    await expect(
      driver.run(
        "INSERT INTO bucket_blobs (site_id, bucket_hash, asset_id, sha256) VALUES ('site_mig000001', 'h1', 'asset_1', 'bb')",
      ),
    ).rejects.toThrow();
    const bySha = await driver.all<{ detail: string }>(
      "EXPLAIN QUERY PLAN SELECT 1 FROM bucket_blobs WHERE site_id = 'site_mig000001' AND sha256 = 'aa'",
    );
    expect(bySha.map((p) => p.detail).join(" ")).toContain("bucket_blobs_sha");
    const pinned = await driver.all<{ detail: string }>(
      "EXPLAIN QUERY PLAN SELECT 1 FROM release_items WHERE site_id = 'site_mig000001' AND blob_sha = 'aa'",
    );
    expect(pinned.map((p) => p.detail).join(" ")).toContain("release_items_blob");
    await driver.close();
  });
});

describe("0047_gc (RFC-0059 §4.1, #767)", () => {
  it("creates the sweep's state and marks; a body mark cannot be set to NULL (the writer guard)", async () => {
    const driver = await BetterSqlite3Driver.open(":memory:");
    await migrate(driver, migrations);
    await driver.run(
      "INSERT INTO gc_objects (site_id, kind, key, state, marked_at) VALUES ('site_mig000001', 'body', 'k', 'deleting', 't')",
    );
    await expect(
      driver.run("UPDATE gc_objects SET state = NULL WHERE site_id = 'site_mig000001'"),
    ).rejects.toThrow("NOT NULL constraint failed: gc_objects.state");
    await expect(
      driver.run("UPDATE gc_objects SET state = 'gone' WHERE site_id = 'site_mig000001'"),
    ).rejects.toThrow();
    const plan = await driver.all<{ detail: string }>(
      "EXPLAIN QUERY PLAN SELECT key FROM gc_objects WHERE site_id = 'site_mig000001' AND kind = 'body' AND state = 'deleting'",
    );
    expect(plan.map((p) => p.detail).join(" ")).toMatch(
      /gc_objects_state|sqlite_autoindex_gc_objects/,
    );
    await driver.run("INSERT INTO gc_state (site_id) VALUES ('site_mig000001')");
    expect(await driver.get("SELECT phase, swept_at FROM gc_state")).toEqual({
      phase: null,
      swept_at: null,
    });
    await driver.close();
  });
});

describe("0052_gc_moves (RFC-0059 §4.3, #766)", () => {
  it("keeps one move pass per site, counts from zero, and restarts a finished one by upsert", async () => {
    const driver = await BetterSqlite3Driver.open(":memory:");
    await migrate(driver, migrations);
    await driver.run("INSERT INTO gc_moves (site_id, started_at) VALUES ('site_mig000001', 't0')");
    expect(
      await driver.get("SELECT cursor, copied, present, missing, finished_at FROM gc_moves"),
    ).toEqual({ cursor: null, copied: 0, present: 0, missing: 0, finished_at: null });
    await driver.run(
      "UPDATE gc_moves SET cursor = 'c', copied = 3, finished_at = 't1' WHERE site_id = 'site_mig000001'",
    );
    await driver.run(
      `INSERT INTO gc_moves (site_id, started_at) VALUES ('site_mig000001', 't2')
ON CONFLICT (site_id) DO UPDATE SET cursor = NULL, copied = 0, started_at = excluded.started_at, finished_at = NULL
WHERE gc_moves.finished_at IS NOT NULL`,
    );
    expect(await driver.get("SELECT cursor, copied, started_at FROM gc_moves")).toEqual({
      cursor: null,
      copied: 0,
      started_at: "t2",
    });
    await driver.close();
  });
});

describe("0053_snapshot_squash (RFC-0059 §4.4, #677)", () => {
  it("leaves the past of existing rows unknown and reads squashedInto from the header", async () => {
    const driver = await BetterSqlite3Driver.open(":memory:");
    await migrate(
      driver,
      migrations.filter((m) => m.name < "0053_snapshot_squash"),
    );
    const insert =
      "INSERT INTO snapshots (id, site_id, parent_id, site_rev, body, created_at) VALUES (?, 'site_mig000001', NULL, 1, ?, 't')";
    await driver.run(insert, ["snap_old", '{"reason":"agentMutation"}']);
    expect((await migrate(driver, migrations)).applied).toEqual([
      "0053_snapshot_squash",
      "0054_site_dirty",
      "0055_snapshot_recorder",
      "0056_site_imports",
      "0057_export_grants",
    ]);
    await driver.run(insert, ["snap_folded", '{"squashedInto":"snap_old"}']);
    await driver.run(insert, ["snap_text", "not json"]);
    expect(
      await driver.all("SELECT id, published, squashed_into FROM snapshots ORDER BY id"),
    ).toEqual([
      { id: "snap_folded", published: null, squashed_into: "snap_old" },
      { id: "snap_old", published: null, squashed_into: null },
      { id: "snap_text", published: null, squashed_into: null },
    ]);
    const plan = await driver.all<{ detail: string }>(
      "EXPLAIN QUERY PLAN SELECT 1 FROM snapshots WHERE site_id = 'site_mig000001' AND squashed_into = 'snap_old'",
    );
    expect(plan.map((p) => p.detail).join(" ")).toContain("snapshots_squashed_into");
    await driver.close();
  });
});

describe("0049_snapshot_inline_nodes (RFC-0059 §6, #685)", () => {
  it("indexes the rows that still carry nodes, and the invalid ones", async () => {
    const driver = await BetterSqlite3Driver.open(":memory:");
    await migrate(
      driver,
      migrations.filter((m) => m.name < "0049_snapshot_inline_nodes"),
    );
    const insert =
      "INSERT INTO snapshots (id, site_id, parent_id, site_rev, body, created_at, root) VALUES (?, 'site_mig000001', NULL, 1, ?, 't', ?)";
    await driver.run(insert, ["snap_inline", '{"nodes":[],"reason":"manual"}', "r1"]);
    await driver.run(insert, ["snap_header", '{"reason":"manual"}', "r2"]);
    await driver.run(insert, ["snap_invalid", '{"broken":true}', "invalid"]);
    await migrate(driver, migrations);
    const ids = (where: string) =>
      driver.all<{ id: string }>(
        `SELECT id FROM snapshots WHERE site_id = 'site_mig000001' AND ${where} ORDER BY id`,
      );
    expect(
      await ids("CASE WHEN json_valid(body) THEN json_type(body, '$.nodes') END IS NOT NULL"),
    ).toEqual([{ id: "snap_inline" }]);
    expect(await ids("root = 'invalid'")).toEqual([{ id: "snap_invalid" }]);
    for (const [where, index] of [
      [
        "CASE WHEN json_valid(body) THEN json_type(body, '$.nodes') END IS NOT NULL",
        "snapshots_inline_nodes",
      ],
      ["root = 'invalid'", "snapshots_invalid"],
    ] as const) {
      const plan = await driver.all<{ detail: string }>(
        `EXPLAIN QUERY PLAN SELECT 1 FROM snapshots WHERE site_id = 'site_mig000001' AND ${where} LIMIT 1`,
      );
      expect(plan.map((p) => p.detail).join(" ")).toContain(index);
    }
    await driver.close();
  });
});

describe("0048_audit_channel: numbered below migrations that shipped first (#800)", () => {
  it("lands on a database that already applied 0049 and 0051", async () => {
    const driver = await BetterSqlite3Driver.open(":memory:");
    await migrate(
      driver,
      migrations.filter((m) => m.name !== "0048_audit_channel"),
    );
    expect(await appliedMigrations(driver)).toContain("0051_passkeys");
    expect((await migrate(driver, migrations)).applied).toEqual(["0048_audit_channel"]);
    const index = await driver.get<{ sql: string }>(
      "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'audit_channel'",
    );
    expect(index?.sql).toContain("(site_id, channel, id) WHERE channel IS NOT NULL");
    await driver.close();
  });
});

describe("0050_drop_snapshot_blobs (RFC-0059 3a-E2, #792)", () => {
  it("drops the table and its index with rows present, after 0051 and 0052 have landed", async () => {
    const driver = await BetterSqlite3Driver.open(":memory:");
    await migrate(
      driver,
      migrations.filter((m) => m.name !== "0050_drop_snapshot_blobs"),
    );
    expect(await appliedMigrations(driver)).toContain("0052_gc_moves");
    await driver.run(
      "INSERT INTO snapshot_blobs (snapshot_id, site_id, sha256) VALUES ('snap_1', 'site_mig000001', ?)",
      ["a".repeat(64)],
    );
    expect((await migrate(driver, migrations)).applied).toEqual(["0050_drop_snapshot_blobs"]);
    expect(
      await driver.all(
        "SELECT name FROM sqlite_master WHERE name IN ('snapshot_blobs', 'snapshot_blobs_site_sha')",
      ),
    ).toEqual([]);
    await driver.close();
  });
});
