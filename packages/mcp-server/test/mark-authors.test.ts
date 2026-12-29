/**
 * RFC-0059, amendment A3 (#941, #942), over MCP: what a call writes names the call's agent in the
 * node's history, whoever took the snapshot, and a live room's checkpoint names the writer whose
 * op it ends with.
 */
import { AuditLog, type Principal } from "@cloudhal/agent-runtime";
import type { Actor, ContentEntry, Page } from "@cloudhal/core-contracts";
import {
  LiveSettingsStore,
  SiteGraphStore,
  type SiteGraphStoreOptions,
  seedStarterSite,
} from "@cloudhal/core-ts";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { beforeEach, describe, expect, it } from "vitest";
import { createCloudhalMcpServer } from "../src/server.ts";
import { liveRooms, type Rooms } from "./live-room-fixture.ts";

const person = { id: "user_owner00001", userId: "u1", role: "owner" as const, name: "Ada" };
const one = { kind: "agent" as const, id: "agent_writer0001", name: "One" };
const two = { kind: "agent" as const, id: "agent_writer0002", name: "Two" };

describe("the author of what a call writes (#941)", () => {
  let sql: BetterSqlite3Driver;
  let store: SiteGraphStore;
  let siteId: string;
  let rooms: Rooms;

  beforeEach(async () => {
    sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    const options: SiteGraphStoreOptions = { sql, blobs: new MemoryBlobStore() };
    store = new SiteGraphStore(options);
    siteId = (await seedStarterSite(store, { name: "Marks", slug: "marks" })).id;
    rooms = liveRooms(options);
    await sql.run("DELETE FROM site_dirty");
  });

  const connect = async (actor: typeof one, scopes: string[] = ["*"]) => {
    const principal = { actor, scopes, mode: "auto", person } as Principal;
    const server = createCloudhalMcpServer({
      store,
      principal,
      audit: new AuditLog(sql),
      stateKey: "live-test-key-at-least-thirty-two-bytes-long",
      live: rooms.rooms,
    });
    const mcp = new Client({ name: "Claude", version: "1.0.0" });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await server.connect(st);
    await mcp.connect(ct);
    return async (name: string, args: Record<string, unknown>) => {
      const res = await mcp.callTool({ name, arguments: args });
      expect(res.isError, JSON.stringify(res.content)).not.toBe(true);
    };
  };
  const author = async (id: string): Promise<Actor | null | undefined> => {
    const mark = await sql.get<{ hash: string; actor: string | null }>(
      "SELECT hash, actor FROM site_dirty WHERE site_id = ? AND node_id = ?",
      [siteId, id],
    );
    if (!mark) return undefined;
    const node = await sql.get<{ hash: string }>("SELECT hash FROM nodes WHERE id = ?", [id]);
    expect(mark.hash).toBe(node?.hash ?? "");
    return mark.actor ? (JSON.parse(mark.actor) as Actor) : null;
  };

  /** Who the newest snapshot that changed the node says it was; its mark went with it. */
  const recorded = async (id: string): Promise<Actor | undefined> => {
    expect(await author(id)).toBeUndefined();
    const row = await sql.get<{ actor: string }>(
      "SELECT actor FROM node_history WHERE site_id = ? AND node_id = ? ORDER BY created_at DESC LIMIT 1",
      [siteId, id],
    );
    return row && (JSON.parse(row.actor) as Actor);
  };

  it("a tool's write names its agent, with and without forms:write", async () => {
    const page = (await store.listPages(siteId)).find((p) => p.path === "/about") as Page;
    const all = await connect(one);
    await all("update_page", { siteId, pageId: page.id, rev: page.rev, title: "One's" });
    expect(await recorded(page.id)).toMatchObject(one);
    const few = await connect(two, ["content:read", "content:write"]);
    await few("update_page", { siteId, pageId: page.id, rev: page.rev + 1, title: "Two's" });
    expect(await recorded(page.id)).toMatchObject(two);
  });

  it("two agents' calls at once: one line of snapshots, and each has its own change", async () => {
    const pages = (await store.listPages(siteId)).filter((p) => p.path !== "/");
    const mine = pages[0] as Page;
    const entry = (await store.listContentEntries(siteId))[0] as ContentEntry;
    const [a, b] = [await connect(one), await connect(two)];
    await Promise.all([
      a("update_page", { siteId, pageId: mine.id, rev: mine.rev, title: "One's" }),
      b("update_entry", { siteId, entryId: entry.id, rev: entry.rev, title: "Two's" }),
    ]);
    expect(await recorded(mine.id)).toMatchObject(one);
    expect(await recorded(entry.id)).toMatchObject(two);
    const rows = await sql.all<{ id: string; parent_id: string | null }>(
      "SELECT id, parent_id FROM snapshots WHERE site_id = ? ORDER BY created_at",
      [siteId],
    );
    rows.forEach((r, i) => {
      expect(r.parent_id).toBe(rows[i - 1]?.id ?? null);
    });
  });

  it("a room's checkpoint names its last writer, and nothing is marked before it", async () => {
    await new LiveSettingsStore(sql).save(siteId, "coordination", 0, person.id);
    const entry = (await store.listContentEntries(siteId))[0] as ContentEntry;
    const [a, b] = [await connect(one), await connect(two)];
    const edit = (i: number, markdown: string) => {
      const block = entry.body.blocks?.[i];
      const op = { op: "replace", block: block?.id, ifHash: block?.hash, markdown };
      return { siteId, entryId: entry.id, rev: entry.rev, ops: [op] };
    };
    await a("edit_body", edit(0, "First by one."));
    await b("edit_body", edit(1, "Then by two."));
    expect(rooms.requests).toHaveLength(2);
    expect(await author(entry.id)).toBeUndefined();
    await rooms.advance(120_000);
    expect((await store.getContentEntry(entry.id))?.rev).toBeGreaterThan(entry.rev);
    expect(await author(entry.id)).toMatchObject(two);
  });
});
