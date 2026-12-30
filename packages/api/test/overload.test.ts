/**
 * #984: a request D1 refuses because it is overloaded is `503 overloaded` with `Retry-After`, sent
 * once; an operation whose snapshot alone was refused answers as done, with the new `rev`, and the
 * next snapshot carries it.
 */
import type { ContentEntry, Menu, Page } from "@cloudhal/core-contracts";
import { GATES_ENFORCED, SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { SqlScheduleStore } from "@cloudhal/schedules/sql";
import {
  MemoryBlobStore,
  type SqlDriver,
  type SqlStatement,
  StorageError,
} from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApi } from "../src/app.ts";

const person = { kind: "human" as const, id: "user_overload001", name: "Ada" };
const D1 = "D1_ERROR: D1 DB is overloaded. Too many resources consumed within a 10 second window.";

/** `sql`, refusing as D1 does what `refuses` names; `sent` counts what it refused. */
function overloadable(sql: SqlDriver) {
  const state = { refuses: (_sql: string) => false as boolean, sent: 0 };
  const guard = (q: string) => {
    if (!state.refuses(q)) return;
    state.sent++;
    throw new Error(D1);
  };
  const driver: SqlDriver = {
    name: sql.name,
    get: async (q, p) => {
      guard(q);
      return sql.get(q, p);
    },
    all: async (q, p) => {
      guard(q);
      return sql.all(q, p);
    },
    run: async (q, p) => {
      guard(q);
      return sql.run(q, p);
    },
    batch: async (statements: readonly SqlStatement[]) => {
      try {
        for (const s of statements) guard(s.sql);
      } catch (cause) {
        throw new StorageError(`batch failed: ${(cause as Error).message}`, cause);
      }
      return sql.batch(statements);
    },
    exec: (q) => sql.exec(q),
    close: () => sql.close(),
  };
  return { driver, state };
}

const NODE_WRITE = /^\s*UPDATE nodes/i;
const SNAPSHOT = /INSERT INTO snapshots\b/i;

describe("an overloaded D1 over REST (#984)", () => {
  let store: SiteGraphStore;
  let d1: ReturnType<typeof overloadable>["state"];
  let siteId: string;
  let call: (method: string, path: string, body?: unknown) => Promise<Response>;

  beforeEach(async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { driver: sql, state } = overloadable(await BetterSqlite3Driver.open(":memory:"));
    d1 = state;
    store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore(), gates: GATES_ENFORCED });
    await store.init();
    siteId = (await seedStarterSite(store, { name: "Busy", slug: "busy" })).id;
    await store.createSnapshot(siteId, { actor: person, reason: "manual" });
    const app = createApi({
      store,
      resolveActor: async () => person,
      schedules: { store: new SqlScheduleStore(sql), maxNewBodies: Number.POSITIVE_INFINITY },
    });
    call = async (method, path, body) =>
      app.request(`/api/sites/${siteId}${path}`, {
        method,
        headers: { "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
  });

  const refused = async (res: Response) => {
    expect(res.status, await res.clone().text()).toBe(503);
    expect(res.headers.get("retry-after")).toBe("10");
    expect(await res.json()).toEqual({
      error: "overloaded",
      message: expect.stringMatching(/Wait 10 seconds.*read it again before you repeat it/),
      details: { retryable: true, retryAfterSeconds: 10 },
    });
  };
  const PENDING = {
    pending: true,
    message: expect.stringMatching(/^The change is saved: do not repeat it/),
    retryAfterSeconds: 10,
  };

  it("a refused save is 503 with Retry-After, sent once", async () => {
    const page = (await store.listPages(siteId))[0] as Page;
    d1.refuses = (q) => NODE_WRITE.test(q);
    await refused(await call("PUT", `/pages/${page.id}`, { ...page, title: "Refused" }));
    expect(d1.sent).toBe(1);
    // A snapshot a person asked for has nothing saved to report.
    d1.refuses = (q) => SNAPSHOT.test(q);
    await refused(await call("POST", "/snapshots", { label: "Mine" }));
  });

  it("an operation whose snapshot is refused is done, and the next snapshot has it", async () => {
    d1.refuses = (q) => SNAPSHOT.test(q);
    const made = await call("POST", "/menus", { key: "footer", items: [] });
    expect(made.status, await made.clone().text()).toBe(201);
    const { menu, snapshot } = (await made.json()) as { menu: Menu; snapshot: unknown };
    expect(snapshot).toEqual(PENDING);
    expect(d1.sent).toBe(1);
    const set = await call("PUT", `/menus/${menu.id}`, { rev: menu.rev, items: [], maxDepth: 2 });
    expect(set.status, await set.clone().text()).toBe(200);
    const next = (await set.json()) as { menu: Menu; snapshot: unknown };
    expect(next.menu.rev).toBe(menu.rev + 1);
    expect(next.snapshot).toEqual(PENDING);

    d1.refuses = () => false;
    const redirect = await call("POST", "/redirects", { from: "/old", to: "/new" });
    const { snapshot: later } = (await redirect.json()) as { snapshot: { id: string } };
    const held = (await store.getSnapshot(later.id))?.nodes.find((n) => n.id === menu.id);
    expect(held?.rev).toBe(next.menu.rev);
  });

  it("a schedule tool's REST call answers the same in both halves", async () => {
    const entry = (await store.listContentEntries(siteId))[0] as ContentEntry;
    const embargo = {
      nodeId: entry.id,
      from: "2999-01-01T00:00:00Z",
      expectedRev: entry.rev,
      apply: "with-next-publish",
    };
    d1.refuses = (q) => NODE_WRITE.test(q);
    await refused(await call("POST", "/gates", embargo));
    d1.refuses = (q) => SNAPSHOT.test(q);
    const set = await call("POST", "/gates", embargo);
    expect(set.status, await set.clone().text()).toBeLessThan(300);
    expect(((await set.json()) as { node: ContentEntry }).node.rev).toBe(entry.rev + 1);
  });
});
