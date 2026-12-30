/**
 * #984: D1 refuses work when it is overloaded. Over MCP a refused call is `overloaded` and says how
 * long to wait; a write whose snapshot alone was refused answers as saved, with its new `rev`, and
 * the next snapshot carries it. Nothing is sent twice.
 */
import { AuditLog } from "@cloudhal/agent-runtime";
import type { ContentEntry, Page } from "@cloudhal/core-contracts";
import {
  type LiveLevel,
  LiveSettingsStore,
  SiteGraphStore,
  seedStarterSite,
} from "@cloudhal/core-ts";
import {
  MemoryBlobStore,
  migrate,
  migrations,
  type SqlDriver,
  type SqlStatement,
  StorageError,
} from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createCloudhalMcpServer } from "../src/server.ts";
import { liveRooms, type Rooms } from "./live-room-fixture.ts";

const agent = { kind: "agent" as const, id: "agent_overload01", name: "Busy agent" };
const person = { kind: "human" as const, id: "user_overload001", name: "Ada" };
const owner = { id: person.id, userId: "u_overload", role: "owner" as const };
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
const AUDIT = /INSERT INTO audit\b/i;

type Data = Record<string, unknown> & { entry: ContentEntry; page: Page };

describe("an overloaded D1 over MCP (#984)", () => {
  let store: SiteGraphStore;
  let d1: ReturnType<typeof overloadable>["state"];
  let sql: SqlDriver;
  let siteId: string;
  let entry: ContentEntry;
  let rooms: Rooms;
  let call: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<{ error: boolean; text: string; data: Data }>;

  beforeEach(async () => {
    const plain = await BetterSqlite3Driver.open(":memory:");
    await migrate(plain, migrations);
    ({ driver: sql, state: d1 } = overloadable(plain));
    const options = { sql, blobs: new MemoryBlobStore() };
    store = new SiteGraphStore(options);
    siteId = (await seedStarterSite(store, { name: "Busy", slug: "busy" })).id;
    entry = await store.createContentEntry({
      siteId,
      collection: "posts",
      slug: "launch",
      locale: "en",
      status: "draft",
      title: "Launch",
      body: { format: "markdown", value: "One.\n\nTwo.\n" },
      fields: {},
      tags: [],
      author: person,
    });
    await store.createSnapshot(siteId, { actor: person, reason: "manual" });
    rooms = liveRooms(options, "log", "short");
    const server = createCloudhalMcpServer({
      store,
      principal: { actor: agent, scopes: ["*"], mode: "auto", person: owner },
      audit: new AuditLog(sql),
      stateKey: "overload-test-key-at-least-thirty-two-bytes",
      live: rooms.rooms,
    });
    const mcp = new Client({ name: "Claude", version: "1.0.0" });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await server.connect(st);
    await mcp.connect(ct);
    await mcp.listTools(); // the client then checks each answer against its output schema too
    call = async (name, args) => {
      const res = await mcp.callTool({ name, arguments: args });
      const text = (res.content as { text?: string }[])[0]?.text ?? "";
      return { error: res.isError === true, text, data: res.structuredContent as Data };
    };
  });

  const rename = (title: string, rev = entry.rev) =>
    call("update_entry", { siteId, entryId: entry.id, rev, title });
  const newest = async () => (await store.listSnapshots(siteId, 1))[0];
  /** The title the site's newest snapshot holds for the article. */
  const recorded = async () => {
    const snap = await store.getSnapshot((await newest())?.id as string);
    const ref = snap?.nodes.find((n) => n.id === entry.id);
    return ref && ((await store.readSnapshotNode(ref, siteId)) as ContentEntry).title;
  };

  it("a refused write is `overloaded`, says how long to wait, and is sent once", async () => {
    d1.refuses = (q) => NODE_WRITE.test(q);
    const res = await rename("Refused");
    expect(res.error).toBe(true);
    expect(res.text).toMatch(/^overloaded: /);
    expect(res.text).toContain("Wait 10 seconds");
    expect(res.text).toContain("read it again before you repeat it");
    expect(res.text).not.toContain("D1_ERROR");
    expect(d1.sent).toBe(1);
  });

  it("the named error stays when the audit row is refused too", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    d1.refuses = (q) => NODE_WRITE.test(q) || AUDIT.test(q);
    expect((await rename("Refused")).text).toMatch(/^overloaded: .*Wait 10 seconds/);
    // Refused before the tool runs: the policy's and the audit's own reads.
    d1.refuses = () => true;
    expect((await rename("Refused")).text).toMatch(/^overloaded: .*Wait 10 seconds/);
  });

  it("a write whose snapshot is refused answers as saved, and the next snapshot has it", async () => {
    const before = await newest();
    d1.refuses = (q) => SNAPSHOT.test(q);
    const res = await rename("Saved");
    expect(res.error, res.text).toBe(false);
    expect(res.data.entry).toMatchObject({ title: "Saved", rev: entry.rev + 1 });
    expect(res.data.snapshot).toEqual({
      pending: true,
      message: expect.stringMatching(/^The change is saved: do not repeat it/),
      retryAfterSeconds: 10,
    });
    expect(d1.sent).toBe(1);
    expect((await store.getContentEntry(entry.id))?.title).toBe("Saved");
    expect((await newest())?.id).toBe(before?.id);

    // The agent goes on with the rev it was given; the snapshot of another node holds both.
    d1.refuses = () => false;
    const page = (await store.listPages(siteId))[0] as Page;
    const next = await call("update_page", {
      siteId,
      pageId: page.id,
      rev: page.rev,
      title: "Later",
    });
    expect(next.error, next.text).toBe(false);
    expect((await newest())?.id).toBe((next.data.snapshot as { id: string }).id);
    expect(await recorded()).toBe("Saved");
    expect((await rename("Again", res.data.entry.rev)).error).toBe(false);
  });

  it("holds for a create, a page, a body edit and a term alike", async () => {
    const pending = { pending: true, retryAfterSeconds: 10 };
    d1.refuses = (q) => SNAPSHOT.test(q);
    const page = (await store.listPages(siteId))[0] as Page;
    const calls: [string, Record<string, unknown>][] = [
      ["create_entry", { siteId, slug: "new", title: "New", body: "Hi." }],
      ["create_page", { siteId, path: "/new", title: "New" }],
      ["update_page", { siteId, pageId: page.id, rev: page.rev, title: "Page" }],
      [
        "edit_body",
        {
          siteId,
          entryId: entry.id,
          rev: entry.rev,
          ops: [
            {
              op: "replace",
              block: entry.body.blocks?.[0]?.id,
              ifHash: entry.body.blocks?.[0]?.hash,
              markdown: "Uno.",
            },
          ],
        },
      ],
      ["propose_term", { siteId, taxonomy: "tag", name: "Busy", reason: "A test" }],
    ];
    for (const [name, args] of calls) {
      const res = await call(name, args);
      expect(res.error, `${name}: ${res.text}`).toBe(false);
      expect(res.data.snapshot, name).toMatchObject(pending);
    }
    expect((await store.getContentEntry(entry.id))?.body.value).toContain("Uno.");
  });

  it("says that the write is saved, and its rev, when only the audit row is refused", async () => {
    d1.refuses = (q) => SNAPSHOT.test(q) || AUDIT.test(q);
    const res = await rename("Saved");
    expect(res.error).toBe(true);
    expect(res.text).toMatch(/^overloaded: The change is saved: do not repeat it\./);
    expect(res.text).toContain(`${entry.id} is now at rev ${entry.rev + 1}`);
    expect(res.text).toContain("Wait 10 seconds");
    expect(d1.sent).toBe(2); // one snapshot, one audit row
    expect((await store.getContentEntry(entry.id))?.title).toBe("Saved");
  });

  it("a snapshot asked for by name fails when it is refused", async () => {
    d1.refuses = (q) => SNAPSHOT.test(q);
    const res = await call("create_snapshot", { siteId, label: "Mine" });
    expect(res.error).toBe(true);
    expect(res.text).toMatch(/^overloaded: /);
  });

  describe("in a live room", () => {
    const level = (to: LiveLevel) => new LiveSettingsStore(sql).save(siteId, to, 0, person.id);

    it("an op whose opening snapshot is refused is not applied, and says so", async () => {
      await level("coordination");
      d1.refuses = (q) => SNAPSHOT.test(q);
      const res = await rename("Held");
      expect(res.error).toBe(true);
      expect(res.text).toMatch(/^overloaded: .*Wait 10 seconds/);
      const { writes } = rooms.sideOf(siteId, { kind: "entry", id: entry.id });
      expect((await writes.held()).node).toMatchObject({ title: "Launch" });
      d1.refuses = () => false;
      const again = await rename("Held");
      expect(again.error, again.text).toBe(false);
      expect(again.data).toMatchObject({ seq: 1, pending: true });
      expect(again.data.snapshot).toHaveProperty("id");
    });

    it("a checkpoint whose opening snapshot is refused waits its 30 s before it asks again", async () => {
      await level("coordination");
      const { writes } = rooms.sideOf(siteId, { kind: "entry", id: entry.id });
      const set = await writes.setField({
        requestId: "rw_overload0001",
        actor: { ...person, presence: "studio" },
        writer: { actor: person, scopes: ["*"] },
        client: "studio",
        field: "title",
        value: "By Ada",
        formsWrite: true,
      } as never);
      expect(set).toMatchObject({ status: "applied" });
      d1.refuses = (q) => SNAPSHOT.test(q);
      await rooms.advance(3_000); // quiet for 2 s: the checkpoint is due
      await new Promise((r) => setTimeout(r, 200));
      expect(d1.sent).toBe(1);
      d1.refuses = () => false;
      await rooms.advance(31_000);
      expect((await store.getContentEntry(entry.id))?.title).toBe("By Ada");
    });
  });
});
