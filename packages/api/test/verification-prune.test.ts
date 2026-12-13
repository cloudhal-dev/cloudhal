/**
 * RFC-0060 §5 (#796): the hourly `auth.verification.prune` job deletes expired `verification`
 * rows only. The rows are the passkey plugin's own challenges, written by Better Auth's adapter,
 * so the stored date format is the real one; on better-sqlite3 and Miniflare D1.
 */
import { SiteGraphStore } from "@cloudhal/core-ts";
import { MemoryBlobStore, type SqlDriver } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { createMiniflareD1, onMiniflare } from "@cloudhal/storage/testing";
import Database from "better-sqlite3";
import { afterAll, describe, expect, it } from "vitest";
import { createAuth } from "../src/auth.ts";
import { pruneExpiredVerifications, verificationPruneJob } from "../src/verification-prune-job.ts";

const ORIGIN = "http://localhost:4321";
const MINUTE = 60_000;

async function challenges(database: unknown, sql: SqlDriver, n: number): Promise<void> {
  const auth = createAuth({
    database,
    sql,
    baseURL: ORIGIN,
    secret: "verification-prune-secret-0123456789abcdef",
    signUp: "open",
    passkeys: { rpID: "localhost", origin: ORIGIN },
  });
  for (let i = 0; i < n; i++) {
    const res = await auth.handler(
      new Request(`${ORIGIN}/api/auth/passkey/generate-authenticate-options`),
    );
    expect(res.status).toBe(200);
  }
}

const count = async (sql: SqlDriver) =>
  (await sql.get<{ n: number }>(`SELECT COUNT(*) AS n FROM "verification"`))?.n ?? 0;

function suite(label: string, open: () => Promise<{ database: unknown; sql: SqlDriver }>) {
  describe(`auth.verification.prune: ${label}`, { timeout: 120_000 }, () => {
    it("keeps live challenges and deletes expired ones, in bounded batches", async () => {
      const { database, sql } = await open();
      const before = Date.now();
      await challenges(database, sql, 5);
      expect(await count(sql)).toBe(5);
      // A row stored as epoch milliseconds is compared as a number, never as text.
      await sql.run(
        `INSERT INTO "verification" ("id", "identifier", "value", "expiresAt", "createdAt", "updatedAt") VALUES (?, ?, ?, ?, ?, ?)`,
        ["ms-row", "x", "y", before + 5 * MINUTE, before, before],
      );

      // Within their five minutes nothing goes.
      expect(await pruneExpiredVerifications(sql, { now: new Date(before + MINUTE) })).toEqual({
        deleted: 0,
        more: false,
      });
      expect(await count(sql)).toBe(6);

      // Expired: two batches of two, then the rest next time.
      const later = new Date(before + 6 * MINUTE);
      expect(await pruneExpiredVerifications(sql, { now: later, batch: 2, batches: 2 })).toEqual({
        deleted: 4,
        more: true,
      });
      const lines: string[] = [];
      const job = verificationPruneJob(sql, (l) => lines.push(l));
      expect(job.name).toBe("auth.verification.prune");
      await job.run({ now: later } as never);
      expect(await count(sql)).toBe(0);
      expect(lines).toEqual(["auth verification: 2 expired row(s) deleted"]);
    });
  });
}

let d1: Awaited<ReturnType<typeof createMiniflareD1>> | undefined;
afterAll(async () => {
  await d1?.dispose();
});

suite("better-sqlite3", async () => {
  const database = new Database(":memory:");
  const sql = new BetterSqlite3Driver(database);
  await new SiteGraphStore({ sql, blobs: new MemoryBlobStore() }).init();
  return { database, sql };
});

onMiniflare("Cloudflare D1 (Miniflare)", () => {
  suite("Cloudflare D1 (Miniflare)", async () => {
    d1 = await createMiniflareD1();
    const sql = new D1Driver(d1.db);
    await new SiteGraphStore({ sql, blobs: new MemoryBlobStore() }).init();
    return { database: d1.db, sql };
  });
});
