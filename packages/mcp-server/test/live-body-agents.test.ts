/**
 * RFC-0058 D4 over a real MCP client ↔ server pair, at the live level `bodies`: while a person
 * edits an article's body live, `get_body` and `get_entry` show it as the room holds it,
 * `edit_body` is checked against those hashes and applied as steps beside the person's typing, a
 * write over the block the person is in is filed as a proposal against a checkpoint of the room's
 * text, and `update_entry` may not replace the body as a whole (`live_body`).
 */
import { AuditLog, type Principal } from "@cloudhal/agent-runtime";
import type { ContentEntry, LiveActor, LiveStepsFrame } from "@cloudhal/core-contracts";
import {
  SiteGraphStore,
  type SiteGraphStoreOptions,
  seedStarterSite,
  sha256Hex,
} from "@cloudhal/core-ts";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { beforeEach, describe, expect, it } from "vitest";
import { readyBody, stepsInRoom } from "../src/live-room.ts";
import { createCloudhalMcpServer } from "../src/server.ts";
import { liveRooms, type Rooms } from "./live-room-fixture.ts";

const person = { id: "user_owner00001", userId: "u1", role: "owner" as const, name: "Ada" };
const ada: LiveActor = {
  kind: "human",
  id: person.id,
  name: "Ada",
  color: "#2f6fdb",
  client: "studio",
};
const one = { kind: "agent" as const, id: "agent_writer0001", name: "One" };

type Structured = Record<string, unknown>;
type Block = { id: string; hash: string; markdown: string };

describe("agents on a live body (D4)", () => {
  let sql: BetterSqlite3Driver;
  let store: SiteGraphStore;
  let options: SiteGraphStoreOptions;
  let siteId: string;
  let entry: ContentEntry;
  let rooms: Rooms;

  beforeEach(async () => {
    sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    options = { sql, blobs: new MemoryBlobStore() };
    store = new SiteGraphStore(options);
    siteId = (await seedStarterSite(store, { name: "Live", slug: "live" })).id;
    const author = { kind: "human" as const, id: "user_author0001", name: "Bo" };
    const paragraphs = Array.from({ length: 6 }, (_, i) => `Para ${i}.`).join("\n\n");
    entry = await store.createContentEntry(
      {
        siteId,
        collection: "posts",
        slug: "bodies",
        locale: "en",
        status: "draft",
        title: "Bodies",
        body: { format: "markdown", value: `${paragraphs}\n` },
        fields: {},
        tags: [],
        author,
      },
      { writer: { actor: author, via: "studio" } },
    );
    // `bodies` is not selectable before D7: stored as a later release would store it.
    await sql.run(
      "INSERT INTO live_settings (site_id, live, max_agents, rev, updated_at, updated_by) VALUES (?, 'bodies', 50, 1, ?, ?)",
      [siteId, new Date(0).toISOString(), person.id],
    );
    // Timed checkpoints wait for the test: none lands between a read's store half and room half.
    rooms = liveRooms(options, "log", "short");
  });

  async function connect() {
    const principal: Principal = { actor: one, scopes: ["*"], mode: "auto", person };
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
      const text = (res.content as { text?: string }[])[0]?.text ?? "";
      return {
        error: res.isError === true,
        text,
        data: (res.structuredContent ?? {}) as Structured,
      };
    };
  }

  const node = () => ({ kind: "entry" as const, id: entry.id });

  /** Ada opens the body live in Studio, works in block `at`, and types `text` into block 1. */
  async function adaTypes(at: string, text: string) {
    const s = rooms.sideOf(siteId, node());
    const side = { ...s, at: { siteId, node: node() } };
    s.room.join("conn_ada0001", ada);
    s.room.receive("conn_ada0001", {
      schemaVersion: 1,
      kind: "presence",
      at: { siteId, node: node(), field: "body", block: at },
      activity: "editing",
    });
    const sender = {
      actor: ada,
      connId: "conn_ada0001",
      access: "edit" as const,
      coordination: true,
      bodies: true,
      formsWrite: false,
    };
    expect(await readyBody(s.writes, sender)).toBe(true);
    // "Para 0." is 9 positions long as a paragraph: block 1's text starts at 10.
    const frame: LiveStepsFrame = {
      schemaVersion: 1,
      kind: "steps",
      version: s.writes.body.version as number,
      steps: [
        { stepType: "replace", from: 10, to: 10, slice: { content: [{ type: "text", text }] } },
      ],
      clientId: "ca",
      batchId: "ca:s:1",
    };
    expect(await stepsInRoom(side, sender, frame)).toBeUndefined();
    return s.writes;
  }

  it("reads the room's body, edits beside Ada, files over her block, refuses a whole body", async () => {
    const stored = entry.body.blocks ?? [];
    const writes = await adaTypes(stored[0]?.id as string, "Hey ");
    const call = await connect();
    // The read is the room's: Ada's typing, its hash, and the last save's rev.
    const read = await call("get_body", { siteId, entryId: entry.id });
    expect(read.error, read.text).toBe(false);
    const blocks = read.data.blocks as Block[];
    expect(read.data.rev).toBe(entry.rev);
    expect(read.data.markdown).toMatch(/^Para 0\.\n\nHey Para 1\./);
    expect(blocks[1]).toMatchObject({
      id: stored[1]?.id,
      hash: await sha256Hex("Hey Para 1."),
      type: "paragraph",
    });
    const got = await call("get_entry", { siteId, entryId: entry.id });
    expect((got.data.entry as ContentEntry).body.value).toBe(read.data.markdown);
    // The store's hash of block 1 is stale against the room's.
    const stale = await call("edit_body", {
      siteId,
      entryId: entry.id,
      rev: entry.rev,
      ops: [{ op: "replace", block: stored[1]?.id, ifHash: stored[1]?.hash, markdown: "No." }],
    });
    expect(stale.error).toBe(true);
    expect(stale.text).toMatch(/^conflict: .*changed since you read it/);
    // A block nobody is in: applied through the room as steps, beside Ada's typing.
    const applied = await call("edit_body", {
      siteId,
      entryId: entry.id,
      rev: entry.rev,
      ops: [{ op: "replace", block: blocks[3]?.id, ifHash: blocks[3]?.hash, markdown: "Tres." }],
    });
    expect(applied.error, applied.text).toBe(false);
    expect(applied.data).toMatchObject({ pending: true, changed: [blocks[3]?.id], rev: entry.rev });
    expect(writes.body.version).toBeGreaterThan(0);
    // The block Ada is in: filed as a proposal, once the room's text is saved.
    const filed = await call("edit_body", {
      siteId,
      entryId: entry.id,
      rev: entry.rev,
      ops: [{ op: "replace", block: blocks[0]?.id, ifHash: blocks[0]?.hash, markdown: "Mine." }],
    });
    expect(filed.error, filed.text).toBe(false);
    expect(filed.data.proposal).toMatchObject({ status: "open" });
    expect(filed.data.notices).toContainEqual(
      expect.objectContaining({ code: "downgraded_to_proposal", reason: "occupied" }),
    );
    const saved = (await store.getContentEntry(entry.id)) as ContentEntry;
    expect(saved.body.value).toBe(
      "Para 0.\n\nHey Para 1.\n\nPara 2.\n\nTres.\n\nPara 4.\n\nPara 5.\n",
    );
    // A whole body may not replace the one people edit live.
    const whole = await call("update_entry", {
      siteId,
      entryId: entry.id,
      rev: saved.rev,
      body: "Gone.\n",
    });
    expect(whole.error).toBe(true);
    expect(whole.text).toMatch(/^conflict: .*edit_body/);
  });
});
