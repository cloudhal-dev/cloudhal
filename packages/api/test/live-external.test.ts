/**
 * RFC-0058 §5 (phase C5) on Node (`MemoryLiveRooms`, as `cloudhal studio` wires it): a page save
 * that bypasses the live room (an API key's `PUT`) is told to the room after it commits. People in
 * the room hear `changed` and then the change as a `pagePatched` by its writer, a listening agent
 * whose scope it touches hears `changed`, and the room's own checkpoints are never told back. A
 * REST write the room answered `merged_live` for carries it in `Cloudhal-Live-Notices`.
 */
import { type Principal, roleScopes } from "@cloudhal/agent-runtime";
import type {
  ContentEntry,
  LiveActor,
  LiveFrame,
  Page,
  Section,
  SurfaceSection,
} from "@cloudhal/core-contracts";
import {
  LiveObserverSlot,
  LiveSettingsStore,
  SiteGraphStore,
  type SiteGraphStoreOptions,
  seedStarterSite,
} from "@cloudhal/core-ts";
import { JOIN_TTL_MS } from "@cloudhal/core-ts/live";
import { CATALOG_SUPPORTED } from "@cloudhal/core-ts/surfaces";
import { liveObserver } from "@cloudhal/mcp-server/tools";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { createApi } from "../src/app.ts";
import type { LiveJoin } from "../src/live/hub.ts";
import type { LivePeer } from "../src/live/memory-conns.ts";
import { MemoryLiveRooms } from "../src/live/memory-rooms.ts";
import { LIVE_NOTICES_HEADER } from "../src/live/notices-header.ts";

const ADA: LiveActor = {
  kind: "human",
  id: "user_nodeext0001",
  name: "Ada",
  color: "#2f6fdb",
  client: "studio",
};
const BOT: LiveActor = { kind: "agent", id: "agent_nodeext001", name: "Bot", color: "#336699" };
const OLIVE = "user_nodeext0003";
const PEOPLE: Record<string, Principal> = {
  // Olive's API key: a REST write that never goes through the room (C4b sequences sessions only).
  "olive-key": {
    actor: { kind: "human", id: OLIVE, name: "Olive" },
    scopes: roleScopes("owner"),
    keyId: "key_nodeext0001",
  },
};

type Frame = LiveFrame & { actor?: { id: string }; rev?: number; changed?: unknown[] };

const stack = (id: string, texts: string[]): Section =>
  ({
    id,
    kind: "surface",
    catalog: "blog@1",
    components: [
      { id: "root", component: "Stack", children: texts.map((_, i) => `h${i}`) },
      ...texts.map((text, i) => ({ id: `h${i}`, component: "Heading", props: { text, level: 2 } })),
    ],
  }) as Section;

const textOf = (page: Page, section: number, id: string): unknown =>
  (page.sections[section] as SurfaceSection).components.find((c) => c.id === id)?.props?.text;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(read: () => T | undefined, ms = 5_000): Promise<T> {
  for (let waited = 0; waited < ms; waited += 20) {
    const found = read();
    if (found !== undefined) return found;
    await sleep(20);
  }
  throw new Error("not in time");
}

let rooms: MemoryLiveRooms | undefined;
afterEach(() => rooms?.close());

async function setup() {
  const sql = await BetterSqlite3Driver.open(":memory:");
  await migrate(sql, migrations);
  // As `cloudhal studio`: the store first, with a slot its rooms attach to.
  const slot = new LiveObserverSlot();
  const options: SiteGraphStoreOptions = {
    sql,
    blobs: new MemoryBlobStore(),
    catalog: CATALOG_SUPPORTED,
    live: slot,
  };
  const store = new SiteGraphStore(options);
  const site = await seedStarterSite(store, { name: "Node", slug: "node-external" });
  await new LiveSettingsStore(sql).save(site.id, "coordination", 0, OLIVE);
  const dee = { kind: "human" as const, id: "user_nodeext0009", name: "Dee" };
  const { page } = await store.createPage(
    site,
    {
      siteId: site.id,
      path: "/node",
      title: "Node",
      locale: "en",
      status: "draft",
      sections: [stack("sec_nodeexta001", ["A0", "A1"]), stack("sec_nodeextb001", ["B0"])],
    },
    { writer: { actor: dee, via: "studio" } },
  );
  rooms = new MemoryLiveRooms({ store: options });
  slot.attach(liveObserver(rooms.mcp, sql));
  const target = { room: { siteId: site.id, kind: "page" as const, nodeId: page.id } };
  const frames: Frame[] = [];
  const peer: LivePeer = {
    send(text) {
      frames.push(JSON.parse(text) as Frame);
      return true;
    },
    close() {},
  };
  const join: LiveJoin = {
    actor: ADA,
    access: "edit",
    jti: crypto.randomUUID(),
    conn: crypto.randomUUID(),
    until: Date.now() + JOIN_TTL_MS,
    coordination: true,
  };
  rooms.attach(target, join, peer);
  const send = (frame: Record<string, unknown>) =>
    (rooms as MemoryLiveRooms).receive(
      target,
      join.conn,
      JSON.stringify({ schemaVersion: 1, ...frame }),
    );
  send({ kind: "hello" });
  const app = createApi({
    store,
    live: rooms.mcp,
    resolvePrincipal: async (c) => PEOPLE[c.req.header("x-test-user") ?? ""],
  });
  const put = (path: string, body: unknown) =>
    app.request(`http://studio.test/api/sites/${site.id}${path}`, {
      method: "PUT",
      headers: { "x-test-user": "olive-key", "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  return { store, site, page, frames, send, put };
}

describe("writes outside a live room on Node (C5)", () => {
  it("tells the room about an API key's page save: changed, then the patch; a listener hears it", async () => {
    const { store, page, frames, send, put } = await setup();
    await until(() => frames.find((f) => f.kind === "welcome"));
    const heard: Frame[] = [];
    const listen = rooms?.mcp.listen;
    if (!listen) throw new Error("no listen");
    await listen(
      page.siteId,
      { kind: "page", id: page.id },
      {
        listenerId: "lsn-nodeext-1",
        actor: BOT,
        scopes: [
          { siteId: page.siteId, node: { kind: "page", id: page.id }, pointer: "/sections/0" },
        ],
        sink: { frames: (f) => heard.push(...(f as Frame[])), end: () => {} },
      },
    );
    // Ada edits section B in the room; it is checkpointed (Node commits every flush).
    send({
      kind: "patch",
      rev: 0,
      ops: [{ op: "replace", path: "/sections/1/components/1/props/text", value: "B0 by Ada" }],
      clientId: "tab-Ada",
      batchId: "tab-Ada:1",
    });
    await until(() => frames.find((f) => f.kind === "pagePatched"));
    const now = (await store.getPage(page.id)) as Page;
    expect(now.rev).toBe(page.rev + 1);
    // Olive's key saves section A from the stored page, past the room.
    const next = structuredClone(now);
    const h0 = (next.sections[0] as SurfaceSection).components[1] as { props: unknown };
    h0.props = { text: "A0 by Olive", level: 2 };
    const res = await put(`/pages/${page.id}`, next);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(res.headers.get(LIVE_NOTICES_HEADER)).toBeNull();
    const changed = await until(() => frames.find((f) => f.kind === "changed"));
    expect(changed).toMatchObject({
      rev: page.rev + 2,
      actor: { id: OLIVE },
      via: "api",
      changed: [{ pointer: "/sections/0/components/1" }],
    });
    const patches = await until(() => {
      const list = frames.filter((f) => f.kind === "pagePatched");
      return list.length >= 2 ? list : undefined;
    });
    expect(patches.map((f) => f.actor?.id)).toEqual([ADA.id, OLIVE]);
    // The listener on section A hears the outside write (and Ada's edit of B not as a change).
    const relayed = await until(() =>
      heard.find((f) => f.kind === "changed" && f.actor?.id === OLIVE),
    );
    expect(relayed).toMatchObject({
      via: "api",
      changed: [{ pointer: "/sections/0/components/1" }],
    });
    // Both edits are in the store, and the room's checkpoints never told it back (one changed).
    await sleep(400);
    const after = (await store.getPage(page.id)) as Page;
    expect([textOf(after, 0, "h0"), textOf(after, 1, "h0")]).toEqual(["A0 by Olive", "B0 by Ada"]);
    expect(frames.filter((f) => f.kind === "changed")).toHaveLength(1);
  });

  it("puts the room's notices for a REST write in Cloudhal-Live-Notices", async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    const store = new SiteGraphStore({
      sql,
      blobs: new MemoryBlobStore(),
      // A room that kept its own unsaved title over the write's.
      live: { nodeChanged: async () => [{ code: "merged_live", fields: ["title"] }] },
    });
    const site = await seedStarterSite(store, { name: "Header", slug: "node-header" });
    const [entry] = (await store.listContentEntries(site.id)) as [ContentEntry];
    const app = createApi({
      store,
      resolvePrincipal: async (c) => PEOPLE[c.req.header("x-test-user") ?? ""],
    });
    const res = await app.request(`http://studio.test/api/sites/${site.id}/entries/${entry.id}`, {
      method: "PUT",
      headers: { "x-test-user": "olive-key", "content-type": "application/json" },
      body: JSON.stringify({ ...entry, title: "Title by Olive" }),
    });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(JSON.parse(res.headers.get(LIVE_NOTICES_HEADER) ?? "null")).toEqual([
      { code: "merged_live", fields: ["title"] },
    ]);
    // The body is the entry, as before.
    expect(await res.json()).toMatchObject({ id: entry.id, title: "Title by Olive" });
  });
});
