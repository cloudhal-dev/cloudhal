/**
 * #342: on Node, Better Auth and the store hold two connections to the project's `data.db`. A
 * sign-up's transaction reads, awaits the password hash, then writes; a store write landing in
 * that await made its snapshot stale (`SQLITE_BUSY_SNAPSHOT`), and a store write after its first
 * write would wait for the lock synchronously, with the event loop that could release it blocked.
 * Here sign-ups race a writer on the store's connection that writes between every turn of the
 * event loop: every sign-up and every store write must succeed.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AuditLog } from "@cloudhal/agent-runtime";
import { SiteGraphStore } from "@cloudhal/core-ts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { createApi } from "../src/app.ts";
import { createAuth } from "../src/auth.ts";
import { openAuthDatabase } from "../src/auth-node.ts";

const SIGN_UPS = 8;

describe("auth and store on one SQLite file (#342)", () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it("sign-ups racing store writes on the same data.db all succeed", async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "cloudhal-auth-race-"));
    // the store's connection, as `openLocalStore` opens it
    const storeSql = await BetterSqlite3Driver.open(path.join(dir, "data.db"));
    const store = new SiteGraphStore({ sql: storeSql, blobs: new MemoryBlobStore() });
    await store.init();
    // Better Auth's own connection, as `cloudhal studio` opens it
    const { database, sql } = await openAuthDatabase(dir);
    const auth = createAuth({
      database,
      sql,
      baseURL: "http://localhost",
      secret: "test-secret-test-secret-test-secret",
      signUp: "open",
    });
    const app = createApi({
      store,
      resolvePrincipal: auth.resolvePrincipal,
      authHandler: auth.handler,
      staff: auth.staff,
    });
    // a store writer between every turn of the event loop (a publish's audit row, a backfill)
    const audit = new AuditLog(storeSql);
    let writing = true;
    let writes = 0;
    const writeErrors: string[] = [];
    const writer = (async () => {
      while (writing) {
        await audit
          .record({
            at: new Date().toISOString(),
            actor: { kind: "system", id: "sys_racewriter", name: "Race" },
            tool: "race.write",
            decision: "allow",
            outcome: "ok",
          })
          .then(
            () => writes++,
            (e: unknown) => writeErrors.push(String(e)),
          );
        await new Promise((r) => setImmediate(r));
      }
    })();
    const started = performance.now();
    const answers = await Promise.all(
      Array.from({ length: SIGN_UPS }, async (_, i) => {
        const res = await app.request("/api/auth/sign-up/email", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name: `Racer ${i}`,
            email: `racer${i}@example.test`,
            password: "correct horse battery",
          }),
        });
        return { status: res.status, body: await res.text() };
      }),
    );
    writing = false;
    await writer;
    const elapsed = performance.now() - started;
    expect(
      answers.filter((a) => a.status !== 200),
      "every sign-up succeeds",
    ).toEqual([]);
    // the store kept writing, and none of its writes failed (they wait for a transaction, in turn)
    expect(writeErrors).toEqual([]);
    expect(writes).toBeGreaterThan(0);
    // nobody waited on SQLite's busy timeout (5 s) with the event loop blocked
    expect(elapsed).toBeLessThan(4_000);
    const users = await sql.all<{ n: number }>("SELECT count(*) AS n FROM user");
    expect(users[0]?.n).toBe(SIGN_UPS);
    await storeSql.close();
  });

  it("keeps the first-user policy on the locked connection (it counts users through Kysely)", async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "cloudhal-auth-race-"));
    const storeSql = await BetterSqlite3Driver.open(path.join(dir, "data.db"));
    const store = new SiteGraphStore({ sql: storeSql, blobs: new MemoryBlobStore() });
    await store.init();
    const { database, sql } = await openAuthDatabase(dir);
    const auth = createAuth({
      database,
      sql,
      baseURL: "http://localhost",
      secret: "test-secret-test-secret-test-secret",
    });
    const app = createApi({
      store,
      resolvePrincipal: auth.resolvePrincipal,
      authHandler: auth.handler,
      staff: auth.staff,
    });
    const signUp = (email: string) =>
      app.request("/api/auth/sign-up/email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: email, email, password: "correct horse battery" }),
      });
    const owner = await signUp("owner@example.test");
    expect(owner.status, await owner.clone().text()).toBe(200);
    expect((await signUp("stranger@example.test")).status).toBe(403);
    await storeSql.close();
  });
});
