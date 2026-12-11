/**
 * RFC-0058 C4b on Node (`MemoryLiveRooms` with the store's options, `cloudhal studio`): people's
 * `patch` frames and an agent's `patch_draft` go through the page room's one sequencer and land
 * together with no 409; `pagePatched` follows the commit to everyone; a Form needs `forms:write`
 * from the join; the `welcome` carries the draft's version, which a restart never moves back; and
 * a person's `PUT /pages/:id` while the room is live is sequenced as their patch and answered as
 * before, with others' edits kept. #627: an agent's `patch_draft` the room files as a page proposal
 * is told to the people in the room as `notice {code: "proposal_filed"}`.
 */
import { type Principal, roleScopes } from "@cloudhal/agent-runtime";
import {
  isValid,
  type LiveActor,
  type Page,
  type Section,
  type SurfaceSection,
} from "@cloudhal/core-contracts";
import {
  LiveSettingsStore,
  SiteGraphStore,
  type SiteGraphStoreOptions,
  seedStarterSite,
} from "@cloudhal/core-ts";
import { JOIN_TTL_MS, type RoomWriteRequest } from "@cloudhal/core-ts/live";
import { CATALOG_SUPPORTED } from "@cloudhal/core-ts/surfaces";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { createApi } from "../src/app.ts";
import type { LiveJoin } from "../src/live/hub.ts";
import type { LivePeer } from "../src/live/memory-conns.ts";
import { MemoryLiveRooms } from "../src/live/memory-rooms.ts";

const human = (id: string, name: string): LiveActor => ({
  kind: "human",
  id,
  name,
  color: "#2f6fdb",
  client: "studio",
});
const ADA = human("user_nodepage001", "Ada");
const BOB = human("user_nodepage002", "Bob");
const OLIVE = "user_nodepage003";
const BOT: LiveActor = { kind: "agent", id: "agent_nodepage01", name: "Bot", color: "#336699" };
const PEOPLE: Record<string, Principal> = {
  olive: {
    actor: { kind: "human", id: OLIVE, name: "Olive" },
    scopes: roleScopes("owner"),
    person: { id: OLIVE, userId: OLIVE, role: "owner", name: "Olive" },
  },
};

type Frame = {
  kind: string;
  code?: string;
  proposalId?: string;
  by?: { id: string };
  rev?: number;
  version?: number;
  actor?: { id: string };
  ops?: unknown[];
  issues?: { code: string; pointer?: string }[];
};

interface TestPeer extends LivePeer {
  readonly frames: Frame[];
}

function peer(): TestPeer {
  const p: TestPeer = {
    frames: [],
    send(text) {
      p.frames.push(JSON.parse(text) as Frame);
      return true;
    },
    close() {},
  };
  return p;
}

const stack = (id: string, texts: string[]): Section =>
  ({
    id,
    kind: "surface",
    catalog: "blog@1",
    components: [
      { id: "root", component: "Stack", children: texts.map((_, i) => `h${i}`) },
      ...texts.map((text, i) => ({
        id: `h${i}`,
        component: "Heading",
        props: { text, level: 2 },
      })),
    ],
  }) as Section;

const setText = (section: number, index: number, value: string) => ({
  op: "replace",
  path: `/sections/${section}/components/${index + 1}/props/text`,
  value,
});

const textOf = (page: Page, section: number, id: string): unknown =>
  (page.sections[section] as SurfaceSection).components.find((c) => c.id === id)?.props?.text;

let rooms: MemoryLiveRooms | undefined;
afterEach(() => rooms?.close());

async function setup() {
  const sql = await BetterSqlite3Driver.open(":memory:");
  await migrate(sql, migrations);
  const options: SiteGraphStoreOptions = {
    sql,
    blobs: new MemoryBlobStore(),
    catalog: CATALOG_SUPPORTED,
  };
  const store = new SiteGraphStore(options);
  const site = await seedStarterSite(store, { name: "Node", slug: "node-pages" });
  await new LiveSettingsStore(sql).save(site.id, "coordination", 0, OLIVE);
  const dee = { kind: "human" as const, id: "user_nodepage009", name: "Dee" };
  const { page } = await store.createPage(
    site,
    {
      siteId: site.id,
      path: "/node",
      title: "Node",
      locale: "en",
      status: "draft",
      sections: [stack("sec_nodepagea1", ["A0", "A1"]), stack("sec_nodepageb1", ["B0"])],
    },
    { writer: { actor: dee, via: "studio" } },
  );
  const target = { room: { siteId: site.id, kind: "page" as const, nodeId: page.id } };
  const start = () => {
    rooms = new MemoryLiveRooms({ store: options });
    return rooms;
  };
  start();
  /** A person's tab on the page: joined and said hello. */
  const open = (actor: LiveActor, join: Partial<LiveJoin> = {}) => {
    const p = peer();
    const j: LiveJoin = {
      actor,
      access: "edit",
      jti: crypto.randomUUID(),
      conn: crypto.randomUUID(),
      until: Date.now() + JOIN_TTL_MS,
      coordination: true,
      ...join,
    };
    (rooms as MemoryLiveRooms).attach(target, j, p);
    let batch = 0;
    const send = (frame: Record<string, unknown>) =>
      (rooms as MemoryLiveRooms).receive(
        target,
        j.conn,
        JSON.stringify({ schemaVersion: 1, ...frame }),
      );
    send({ kind: "hello" });
    const patch = (rev: number, ops: unknown[]) =>
      send({
        kind: "patch",
        rev,
        ops,
        clientId: `tab-${actor.name}`,
        batchId: `tab-${actor.name}:${j.conn}:${++batch}`,
      });
    return { peer: p, patch, send };
  };
  const app = createApi({
    store,
    live: (rooms as MemoryLiveRooms).mcp,
    resolvePrincipal: async (c) => PEOPLE[c.req.header("x-test-user") ?? ""],
  });
  const put = async (body: Page) => {
    const res = await app.request(`http://studio.test/api/sites/${site.id}/pages/${page.id}`, {
      method: "PUT",
      headers: { "x-test-user": "olive", "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  return { sql, store, page, open, put, start };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until<T>(read: () => T | undefined, ms = 5_000): Promise<T> {
  for (let waited = 0; waited < ms; waited += 20) {
    const found = read();
    if (found !== undefined) return found;
    await sleep(20);
  }
  throw new Error("not in time");
}

const welcome = (p: TestPeer) => until(() => p.frames.find((f) => f.kind === "welcome"));
const patched = (p: TestPeer, n: number) => async () => {
  await until(() =>
    p.frames.filter((f) => f.kind === "pagePatched").length >= n ? true : undefined,
  );
  return p.frames.filter((f) => f.kind === "pagePatched");
};

describe("page patches in a Node room (C4b)", () => {
  it("lands two people's patches and an agent's patch_draft together, sent once committed", async () => {
    const { sql, store, page, open } = await setup();
    const ada = open(ADA);
    const bob = open(BOB);
    expect(await welcome(ada.peer)).toMatchObject({ version: 0 });
    ada.patch(0, [setText(0, 0, "A0 by Ada")]);
    bob.patch(0, [setText(1, 0, "B0 by Bob")]);
    const write = (rooms as MemoryLiveRooms).mcp.write;
    if (!write) throw new Error("no writes");
    const request: RoomWriteRequest = {
      requestId: "rw_nodepage_0000000001",
      actor: BOT,
      writer: { actor: { kind: "agent", id: BOT.id, name: BOT.name }, scopes: ["*"] },
      client: "mcp test",
      tool: "patch_draft",
      args: {
        siteId: page.siteId,
        pageId: page.id,
        rev: page.rev,
        ops: [setText(0, 1, "A1 by Bot")],
      },
      formsWrite: false,
      at: { siteId: page.siteId, node: { kind: "page", id: page.id } },
      touch: { call: { tool: "patch_draft" } },
    };
    const node = { kind: "page" as const, id: page.id };
    expect(await write(page.siteId, node, request)).toMatchObject({ status: "applied" });
    for (const p of [ada.peer, bob.peer]) {
      const frames = await patched(p, 3)();
      expect(frames.map((f) => f.actor?.id)).toEqual([ADA.id, BOB.id, BOT.id]);
      expect(frames.map((f) => f.rev)).toEqual([1, 2, 3]);
    }
    const stored = (await store.getPage(page.id)) as Page;
    expect([textOf(stored, 0, "h0"), textOf(stored, 1, "h0"), textOf(stored, 0, "h1")]).toEqual([
      "A0 by Ada",
      "B0 by Bob",
      "A1 by Bot",
    ]);
    const rows = await sql.all<{ actor_id: string; channel: string; tool: string }>(
      "SELECT actor_id, channel, tool FROM audit WHERE node_id = ? AND seq IS NOT NULL ORDER BY seq",
      [page.id],
    );
    expect(rows).toEqual([
      { actor_id: ADA.id, channel: "studio", tool: "page_patch" },
      { actor_id: BOB.id, channel: "studio", tool: "page_patch" },
      { actor_id: BOT.id, channel: "mcp", tool: "patch_draft" },
    ]);
  });

  it("#627: tells the room's people when it files an agent's patch_draft as a page proposal", async () => {
    const { store, page, open } = await setup();
    const ada = open(ADA);
    const bob = open(BOB);
    await welcome(ada.peer);
    await welcome(bob.peer);
    // Ada works in the first section: the agent's write there becomes a proposal.
    const node = { kind: "page" as const, id: page.id };
    ada.send({
      kind: "presence",
      at: { siteId: page.siteId, node, pointer: "/sections/0" },
      activity: "editing",
    });
    const write = (rooms as MemoryLiveRooms).mcp.write;
    if (!write) throw new Error("no writes");
    const answer = await write(page.siteId, node, {
      requestId: "rw_nodepage_0000000627",
      actor: BOT,
      writer: { actor: { kind: "agent", id: BOT.id, name: BOT.name }, scopes: ["*"] },
      client: "mcp test",
      tool: "patch_draft",
      args: { siteId: page.siteId, pageId: page.id, rev: page.rev, ops: [setText(0, 1, "Bot")] },
      formsWrite: false,
      at: { siteId: page.siteId, node },
      touch: { call: { tool: "patch_draft" } },
    });
    if (answer.status !== "proposed") throw new Error(`not filed: ${answer.status}`);
    const proposalId = (answer.result.proposal as { id: string }).id;
    expect((await store.pageProposals.list(page.siteId, { nodeId: page.id }))[0]?.id).toBe(
      proposalId,
    );
    for (const p of [ada.peer, bob.peer]) {
      const filed = await until(() => p.frames.find((f) => f.code === "proposal_filed"));
      expect(filed).toMatchObject({ kind: "notice", proposalId, by: { id: BOT.id } });
      expect(isValid("live-frame", filed)).toBe(true);
    }
    // Told once: the next batches carry it no more.
    await sleep(200);
    for (const p of [ada.peer, bob.peer])
      expect(p.frames.filter((f) => f.code === "proposal_filed")).toHaveLength(1);
    expect((await store.getPage(page.id))?.rev).toBe(page.rev);
  });

  it("refuses a Form to a join without forms:write, to the sender alone", async () => {
    const { store, page, open } = await setup();
    const ada = open(ADA);
    const bob = open(BOB);
    await welcome(ada.peer);
    const form = {
      id: "sec_nodeform0001",
      kind: "surface",
      catalog: "blog@1",
      components: [
        { id: "root", component: "Stack", children: ["f"] },
        {
          id: "f",
          component: "Form",
          props: {
            purpose: "contact",
            submitLabel: "Send",
            successMessage: "Thanks.",
            privacyHref: "/privacy",
          },
          children: ["email"],
        },
        { id: "email", component: "TextField", props: { label: "Email", name: "email" } },
      ],
    };
    ada.patch(0, [{ op: "add", path: "/sections/-", value: form }]);
    const rejected = await until(() => ada.peer.frames.find((f) => f.kind === "rejected"));
    expect(rejected).toMatchObject({ code: "missing_scope" });
    await sleep(400);
    expect(bob.peer.frames.some((f) => f.kind === "rejected" || f.kind === "pagePatched")).toBe(
      false,
    );
    expect((await store.getPage(page.id))?.sections).toHaveLength(2);
  });

  it("sequences a person's PUT while the room is live: others' edits kept, no 409", async () => {
    const { store, page, open, put } = await setup();
    const ada = open(ADA);
    await welcome(ada.peer);
    ada.patch(0, [setText(1, 0, "B0 by Ada")]);
    await patched(ada.peer, 1)();
    const stored = (await store.getPage(page.id)) as Page;
    expect(stored.rev).toBe(page.rev + 1);
    // An old client read the page before Ada's edit and saves it whole with another heading.
    const sent = structuredClone(page);
    const h0 = (sent.sections[0] as SurfaceSection).components[1] as { props: unknown };
    h0.props = { text: "A0 by Olive", level: 2 };
    const res = await put(sent);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.rev).toBe(page.rev + 2);
    const after = (await store.getPage(page.id)) as Page;
    expect([textOf(after, 0, "h0"), textOf(after, 1, "h0")]).toEqual(["A0 by Olive", "B0 by Ada"]);
    // Ada's tab hears Olive's save as a pagePatched.
    const frames = await patched(ada.peer, 2)();
    expect(frames[1]).toMatchObject({ actor: { id: OLIVE } });
    // With nobody in the room and nothing waiting, PUT is the store's CAS as before.
    rooms?.close();
    const stale = await put({ ...after, rev: page.rev });
    expect(stale.status).toBe(409);
  });

  it("never moves the welcome's version back across a restart", async () => {
    const { store, page, open, start } = await setup();
    const ada = open(ADA);
    await welcome(ada.peer);
    ada.patch(0, [setText(0, 0, "one")]);
    ada.patch(1, [setText(0, 1, "two")]);
    expect((await patched(ada.peer, 2)()).map((f) => f.rev)).toEqual([1, 2]);
    rooms?.close();
    start();
    const again = open(ADA);
    expect(await welcome(again.peer)).toMatchObject({ version: 2 });
    again.patch(2, [setText(1, 0, "three")]);
    expect((await patched(again.peer, 1)()).map((f) => f.rev)).toEqual([3]);
    const stored = (await store.getPage(page.id)) as Page;
    expect([textOf(stored, 0, "h0"), textOf(stored, 0, "h1"), textOf(stored, 1, "h0")]).toEqual([
      "one",
      "two",
      "three",
    ]);
  });
});
