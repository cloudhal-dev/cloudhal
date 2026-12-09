/**
 * RFC-0058 §5 (phase C5): what a write outside the room changed (`changedParts`), whether it
 * touches what the room has not stored (`touchesUnflushed`), and what listening agents hear of
 * the document's changes (`listenedFrames`, `ListenerView.route`'s `changed`).
 */
import type {
  ContentEntry,
  LiveActor,
  LiveChangedFrame,
  LiveFrame,
  Page,
} from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import {
  changedParts,
  type ListenedNode,
  ListenerView,
  listenedFrames,
  touchesUnflushed,
} from "../src/live/index.ts";

const SITE = "site_01HZX8K3Q9";
const PAGE = { kind: "page", id: "page_01J0CD34EF" } as const;
const ENTRY = { kind: "entry", id: "ent_01J0CD34EF" } as const;
const OLIVE: LiveActor = { kind: "human", id: "user_01HZX9AA12", name: "Olive", color: "#2f6fdb" };
const BOT: LiveActor = { kind: "agent", id: "agent_01HZX9AA13", name: "Bot", color: "#336699" };

const section = (id: string, text: string) => ({
  id,
  kind: "surface",
  catalog: "blog@1",
  components: [
    { id: "root", component: "Stack", children: ["h"] },
    { id: "h", component: "Heading", props: { text, level: 2 } },
  ],
});

const page = (a: string, b: string, title = "Page"): Page =>
  ({
    schemaVersion: 1,
    id: PAGE.id,
    siteId: SITE,
    rev: 3,
    title,
    path: "/p",
    locale: "en",
    status: "draft",
    sections: [section("sec_extparta001", a), section("sec_extpartb001", b)],
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  }) as unknown as Page;

const block = (id: string, hash: string) => ({ id, hash });
const entry = (blocks: { id: string; hash: string }[], value: string, title = "Entry") =>
  ({
    schemaVersion: 1,
    id: ENTRY.id,
    siteId: SITE,
    rev: 3,
    collection: "posts",
    slug: "e",
    locale: "en",
    status: "draft",
    title,
    body: { format: "markdown", value, blocks },
    fields: {},
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  }) as unknown as ContentEntry;

describe("changedParts", () => {
  it("locates a page's fields and components, and an entry's blocks by id", () => {
    const at = { siteId: SITE, node: PAGE };
    expect(changedParts(at, page("A", "B"), page("A2", "B", "New"))).toEqual([
      { siteId: SITE, node: PAGE, field: "title" },
      { siteId: SITE, node: PAGE, pointer: "/sections/0/components/1" },
    ]);
    const e = { siteId: SITE, node: ENTRY };
    const before = entry(
      [block("blk_extpart0001", "h1"), block("blk_extpart0002", "h2")],
      "a\n\nb\n",
    );
    const after = entry(
      [block("blk_extpart0001", "h1"), block("blk_extpart0003", "h3")],
      "a\n\nc\n",
    );
    expect(changedParts(e, before, after)).toEqual([
      { siteId: SITE, node: ENTRY, field: "body", block: "blk_extpart0002" },
      { siteId: SITE, node: ENTRY, field: "body", block: "blk_extpart0003" },
    ]);
    // Nothing told apart: the node.
    expect(changedParts(e, before, before)).toEqual([{ siteId: SITE, node: ENTRY }]);
  });
});

describe("touchesUnflushed", () => {
  it("is true only where both changed the same section or block; fields merge instead", () => {
    const base = page("A", "B");
    expect(touchesUnflushed(base, page("A by room", "B"), page("A", "B by write"))).toBe(false);
    expect(touchesUnflushed(base, page("A by room", "B"), page("A by write", "B"))).toBe(true);
    expect(touchesUnflushed(base, page("A", "B", "Room"), page("A", "B", "Write"))).toBe(false);
    const b1 = block("blk_extpart0001", "h1");
    const b2 = block("blk_extpart0002", "h2");
    const was = entry([b1, b2], "a\n\nb\n");
    const room = entry([block("blk_extpart0001", "x"), b2], "x\n\nb\n");
    expect(
      touchesUnflushed(was, room, entry([b1, block("blk_extpart0002", "y")], "a\n\ny\n")),
    ).toBe(false);
    expect(
      touchesUnflushed(was, room, entry([block("blk_extpart0001", "z"), b2], "z\n\nb\n")),
    ).toBe(true);
  });
});

describe("what listeners hear of the document (C5)", () => {
  const node: ListenedNode = { siteId: SITE, node: PAGE, rev: 7 };
  const changed = (actor: LiveActor, at: LiveChangedFrame["changed"]): LiveChangedFrame => ({
    schemaVersion: 1,
    kind: "changed",
    seq: 4,
    rev: 8,
    changed: at,
    actor,
    via: "api",
  });

  it("sums up fields and patches as changed, skipping what a changed already told", () => {
    const frames: LiveFrame[] = [
      {
        schemaVersion: 1,
        kind: "fieldDelta",
        seq: 5,
        fields: [
          { field: "title", value: "T", hash: "h", actor: BOT, at: "2026-12-01T00:00:00.000Z" },
        ],
      },
      {
        schemaVersion: 1,
        kind: "pagePatched",
        seq: 6,
        rev: 9,
        ops: [{ op: "replace", path: "/sections/1/components/1/props/text", value: "x" }],
        actor: BOT,
      },
    ];
    expect(listenedFrames(frames, node)).toEqual([
      expect.objectContaining({
        kind: "changed",
        seq: 5,
        rev: 7,
        via: "mcp",
        changed: [{ siteId: SITE, node: PAGE, field: "title" }],
      }),
      expect.objectContaining({
        kind: "changed",
        seq: 6,
        rev: 9,
        changed: [{ siteId: SITE, node: PAGE, pointer: "/sections/1/components/1" }],
      }),
    ]);
    const outside = changed(BOT, [{ siteId: SITE, node: PAGE }]);
    expect(listenedFrames([outside, ...frames], node)).toEqual([outside]);
    expect(listenedFrames(frames, undefined)).toEqual([]);
  });

  it("relays a changed frame's locators in scope; blocks outside go to the digest", () => {
    const view = new ListenerView({
      id: "lsn_1",
      actorId: BOT.id,
      scopes: [{ siteId: SITE, node: ENTRY, field: "body", block: "blk_extpart0001" }],
    });
    const frame = changed({ ...OLIVE, avatar: "https://example.test/o.png" }, [
      { siteId: SITE, node: ENTRY, field: "body", block: "blk_extpart0001" },
      { siteId: SITE, node: ENTRY, field: "body", block: "blk_extpart0002" },
      { siteId: SITE, node: ENTRY, field: "title" },
    ]);
    const routed = view.route(frame) as LiveChangedFrame;
    expect(routed.changed).toEqual([
      { siteId: SITE, node: ENTRY, field: "body", block: "blk_extpart0001" },
    ]);
    expect(routed.actor).not.toHaveProperty("avatar");
    const digest = view.digest(9, { people: 1, agents: 1 }, Date.now());
    expect(digest?.changedBlocks).toEqual(["blk_extpart0002"]);
    expect(view.route(changed(OLIVE, [{ siteId: SITE, node: ENTRY, field: "title" }]))).toBe(
      undefined,
    );
  });
});
