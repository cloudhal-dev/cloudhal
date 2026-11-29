/**
 * #324: graph writes caught while D1 moves, on every backend. `HandoffDriver` fails the next write
 * with D1's transient error, either before the write reaches the database (it was lost) or after
 * it applied (only its answer was lost), and the store must report success either way, with the
 * write applied exactly once; a concurrent write in between must still be a ConflictError.
 */
import type { RunResult, SqlDriver, SqlStatement, SqlValue } from "@cloudhal/storage";
import { dropAllTables } from "@cloudhal/storage/testing";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { ConflictError } from "./errors.ts";
import { seedStarterSite } from "./seed.ts";
import { SiteGraphStore } from "./store.ts";
import type { StoreFactory } from "./testing.ts";

type When = "before" | "after";

/** What workerd's D1 binding throws when the database moves under a request. */
const lost = () =>
  Object.assign(new Error("D1_ERROR: Network connection lost."), {
    cause: new Error("Network connection lost."),
  });

/** A driver whose next write (`run` or `batch`, not the `op_guards` sweep) fails transiently. */
export class HandoffDriver implements SqlDriver {
  readonly name: string;
  readonly #inner: SqlDriver;
  #armed: { when: When; meanwhile?: () => Promise<void> } | undefined;
  shots = 0;

  constructor(inner: SqlDriver) {
    this.#inner = inner;
    this.name = inner.name;
  }

  /** Fails the next write; `meanwhile` runs (another writer) before the failure is thrown. */
  arm(when: When, meanwhile?: () => Promise<void>): void {
    this.#armed = { when, ...(meanwhile ? { meanwhile } : {}) };
  }

  async #shoot<T>(write: () => Promise<T>): Promise<T> {
    const armed = this.#armed;
    if (!armed) return write();
    this.#armed = undefined;
    this.shots++;
    if (armed.when === "after") await write();
    await armed.meanwhile?.();
    throw lost();
  }

  get<T extends Record<string, unknown>>(sql: string, params?: readonly SqlValue[]) {
    return this.#inner.get<T>(sql, params);
  }
  all<T extends Record<string, unknown>>(sql: string, params?: readonly SqlValue[]) {
    return this.#inner.all<T>(sql, params);
  }
  run(sql: string, params?: readonly SqlValue[]): Promise<RunResult> {
    if (sql.startsWith("DELETE FROM op_guards")) return this.#inner.run(sql, params);
    return this.#shoot(() => this.#inner.run(sql, params));
  }
  batch(statements: readonly SqlStatement[]): Promise<RunResult[]> {
    return this.#shoot(() => this.#inner.batch(statements));
  }
  exec(sql: string): Promise<void> {
    return this.#inner.exec(sql);
  }
  close(): Promise<void> {
    return this.#inner.close();
  }
}

export function handoffSuite(label: string, factory: StoreFactory): void {
  describe(`graph writes across a D1 move (#324): ${label}`, () => {
    let store: SiteGraphStore;
    let other: SiteGraphStore;
    let sql: HandoffDriver;
    let siteId: string;

    beforeEach(async () => {
      const made = await factory.create();
      await dropAllTables(made.sql);
      sql = new HandoffDriver(made.sql);
      store = new SiteGraphStore({ sql, blobs: made.blobs });
      // a second writer on the same database, untouched by the failures
      other = new SiteGraphStore({ sql: made.sql, blobs: made.blobs });
      await store.init();
      siteId = (await seedStarterSite(store, { name: "Handoff", slug: "handoff" })).id;
    });

    afterAll(async () => {
      await factory.dispose?.();
    });

    const post = async () => {
      const e = (await store.listContentEntries(siteId)).find((x) => x.slug === "hello-world");
      if (!e) throw new Error("no starter post");
      return e;
    };

    for (const when of ["before", "after"] as const) {
      it(`an entry update lost ${when} it applied succeeds, applied once`, async () => {
        const e = await post();
        sql.arm(when);
        const saved = await store.updateContentEntry({ ...e, title: `Moved ${when}` });
        expect(sql.shots).toBe(1);
        expect(saved.rev).toBe(e.rev + 1);
        const stored = await store.getContentEntry(e.id);
        expect(stored).toMatchObject({ rev: e.rev + 1, title: `Moved ${when}` });
      });

      it(`a multi-node operation (a redirect) lost ${when} it applied succeeds, applied once`, async () => {
        sql.arm(when);
        await store.createRedirect({
          siteId,
          from: `/old-${when}`,
          to: "/about",
          status: 301,
          match: "exact",
          reason: "manual",
        });
        expect(sql.shots).toBe(1);
        const mine = (await store.listRedirects(siteId)).filter((r) => r.from === `/old-${when}`);
        expect(mine).toHaveLength(1);
      });

      it(`a snapshot and a publish lost ${when} they applied succeed, applied once`, async () => {
        const actor = { kind: "human" as const, id: "user_01HANDOFF0001", name: "Owner" };
        sql.arm(when);
        const snap = await store.createSnapshot(siteId, { actor, reason: "publish" });
        expect((await store.listSnapshots(siteId)).filter((s) => s.id === snap.id)).toHaveLength(1);
        const site = await store.getSite(siteId);
        sql.arm(when);
        const published = await store.publish(site as NonNullable<typeof site>, snap.id);
        expect(sql.shots).toBe(2);
        expect(published.publishedSnapshotId).toBe(snap.id);
        expect((await store.getSite(siteId))?.rev).toBe((site?.rev ?? 0) + 1);
      });

      it(`an entry delete lost ${when} it applied succeeds`, async () => {
        const e = await post();
        sql.arm(when);
        await store.deleteContentEntry(e);
        expect(await store.getContentEntry(e.id)).toBeUndefined();
      });
    }

    it("a write lost while another writer moved the node is a ConflictError, as before", async () => {
      const e = await post();
      sql.arm("before", async () => {
        await other.updateContentEntry({ ...e, title: "Someone else" });
      });
      await expect(store.updateContentEntry({ ...e, title: "Mine" })).rejects.toBeInstanceOf(
        ConflictError,
      );
      expect((await store.getContentEntry(e.id))?.title).toBe("Someone else");
    });

    it("an operation lost while another writer moved what it read is a ConflictError", async () => {
      const e = await post();
      const site = await store.getSite(siteId);
      sql.arm("before", async () => {
        await other.updateSite({ ...(site as NonNullable<typeof site>), name: "Renamed" });
      });
      await expect(
        store.updateSite({ ...(site as NonNullable<typeof site>), name: "Mine" }),
      ).rejects.toBeInstanceOf(ConflictError);
      expect((await store.getSite(siteId))?.name).toBe("Renamed");
      expect((await store.getContentEntry(e.id))?.rev).toBe(e.rev);
    });
  });
}
