/**
 * Node-only auth helpers (SQLite file + on-disk secret). Kept out of `./auth` so Worker bundles
 * never see `better-sqlite3` or `node:fs`.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { SqlDriver } from "@cloudhal/storage";
import {
  type CloudhalAuth,
  createAuth,
  type McpOauthServerOptions,
  type PasskeySettings,
  trustedOriginsWithOwn,
} from "./auth.ts";
import { CLIENT_ADDRESS_HEADER } from "./tokens.ts";

/**
 * Better Auth's connection to the project's `data.db` (`AuthOptions.database`, its transactions in
 * the file's lock, #342) and Cloudhal's driver on that same connection (`AuthOptions.sql`).
 */
export async function openAuthDatabase(
  dataDir: string,
): Promise<{ readonly database: unknown; readonly sql: SqlDriver }> {
  const mod = await import("better-sqlite3");
  const { BetterSqlite3Driver, SQLITE_BUSY_TIMEOUT_MS, sqliteFileLock } = await import(
    "@cloudhal/storage/sqlite"
  );
  const { lockedAuthDatabase } = await import("./auth-sqlite.ts");
  const file = path.join(dataDir, "data.db");
  const database = new mod.default(file, { timeout: SQLITE_BUSY_TIMEOUT_MS });
  database.pragma("journal_mode = WAL");
  // the store's connection to this file takes the same lock (#342, auth-sqlite.ts)
  const lock = sqliteFileLock(file);
  return {
    database: lockedAuthDatabase(database, lock),
    sql: new BetterSqlite3Driver(database, { lock }),
  };
}

/**
 * Node helper for `cloudhal studio`: opens the project's SQLite file for Better Auth and keeps a
 * per-project secret in `<dataDir>/auth-secret` so sessions survive restarts.
 */
export async function createAuthFor(options: {
  dataDir: string;
  baseURL: string;
  trustedOrigins?: readonly string[];
  /**
   * Also trust the origin each request was made to (`trustedOriginsWithOwn`): a Studio served
   * without a public origin, reached at whatever address the browser used (#165). `"loopback"`:
   * only when that origin names this machine (a server listening on loopback).
   */
  trustRequestOrigin?: boolean | "any" | "loopback" | undefined;
  /**
   * The token the first account must present while nobody has one (`AuthOptions.setupToken`), so
   * a fresh Studio on a network cannot be claimed by whoever reaches it first (#165).
   */
  setupToken?: string | undefined;
  /** `"always"` runs Better Auth's Origin check under `NODE_ENV=test` (`AuthOptions.originCheck`). */
  originCheck?: "always" | undefined;
  /** RFC-0044: run the OAuth authorization server (`mcpOauthFor` decides). */
  mcpOauth?: McpOauthServerOptions | undefined;
  /** RFC-0060 §6: where passkeys work (`AuthOptions.passkeys`); unset, they are off. */
  passkeys?: PasskeySettings | undefined;
}): Promise<CloudhalAuth> {
  const { database, sql } = await openAuthDatabase(options.dataDir);
  const secret = process.env.BETTER_AUTH_SECRET ?? (await loadOrCreateSecret(options.dataDir));
  const origins = options.trustedOrigins ?? [];
  return createAuth({
    database,
    // Membership and invites run guarded statements on the same connection (RFC-0005).
    sql,
    baseURL: options.baseURL,
    secret,
    trustedOrigins: options.trustRequestOrigin
      ? trustedOriginsWithOwn(origins, { loopbackOnly: options.trustRequestOrigin === "loopback" })
      : origins,
    setupToken: options.setupToken,
    // `serveNode` writes the client's address here; Better Auth's own default is X-Forwarded-For.
    clientAddressHeader: CLIENT_ADDRESS_HEADER,
    originCheck: options.originCheck,
    mcpOauth: options.mcpOauth,
    passkeys: options.passkeys,
  });
}

async function loadOrCreateSecret(dataDir: string): Promise<string> {
  const file = path.join(dataDir, "auth-secret");
  try {
    return (await readFile(file, "utf8")).trim();
  } catch {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    const secret = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    await mkdir(dataDir, { recursive: true });
    await writeFile(file, `${secret}\n`, { mode: 0o600 });
    return secret;
  }
}
