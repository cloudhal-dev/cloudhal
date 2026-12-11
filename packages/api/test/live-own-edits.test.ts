/**
 * RFC-0058 §4's own-only live edits on Node (#619): people who may write an article only because
 * it is theirs (`content:write:own`, or `content:draft:own` on a never-published draft) join its
 * room with `edit` access, as REST's entry writer would let them update it, and the room checks
 * every write again against the article it holds then. A field set lands on one's own draft and is
 * ignored on someone else's; once the draft is published (or its author changes) the next write,
 * body steps and claim frames included, is refused with REST's code and the connection rejoins,
 * as a viewer. Through the `/live` routes (join, the server-sent events fallback, frames up) and
 * on `MemoryLiveRooms` directly.
 */
import {
  PEOPLE_ONLY_OWNERSHIP,
  type Principal,
  type Role,
  roleScopes,
} from "@cloudhal/agent-runtime";
import type { Actor, ContentEntry, LiveActor, Site } from "@cloudhal/core-contracts";
import {
  LiveObserverSlot,
  LiveSettingsStore,
  SiteGraphStore,
  type SiteGraphStoreOptions,
  seedStarterSite,
} from "@cloudhal/core-ts";
import {
  bodySchema,
  CommitClient,
  type StepBatch,
  stepsFromJSON,
} from "@cloudhal/core-ts/body-doc";
import {
  EDITOR_SCHEMA_FINGERPRINT,
  JOIN_TTL_MS,
  type LiveOwnGrant,
  valueHash,
} from "@cloudhal/core-ts/live";
import { CATALOG_SUPPORTED } from "@cloudhal/core-ts/surfaces";
import { liveObserver } from "@cloudhal/mcp-server/tools";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { createApi } from "../src/app.ts";
import type { ApiDeps } from "../src/context.ts";
import type { LiveJoin } from "../src/live/hub.ts";
import type { LivePeer } from "../src/live/memory-conns.ts";
import { type NodeLive, nodeLive } from "../src/node.ts";

type Frame = Record<string, unknown> & { kind: string; code?: string; seq?: number };

const person = (id: string, name: string, role: Role): Principal => ({
  actor: { kind: "human", id, name },
  scopes: roleScopes(role),
  person: { id, userId: id, role, name },
});
const PEOPLE: Record<string, Principal> = {
  cora: person("user_01HZXOWNC01", "Cora", "contributor"),
  abe: person("user_01HZXOWNA01", "Abe", "author"),
  ed: person("user_01HZXOWNE01", "Ed", "editor"),
};
const liveActor = (p: Principal): LiveActor => ({
  kind: "human",
  id: p.actor.id,
  name: p.actor.name as string,
  color: "#2f6fdb",
  client: "studio",
});
const actorOf = (key: string): Actor => (PEOPLE[key] as Principal).actor;

let live: NodeLive | undefined;
afterEach(() => live?.close());

async function until<T>(read: () => T | undefined | Promise<T | undefined>, ms = 10_000) {
  const end = Date.now() + ms;
  for (;;) {
    const found = await read();
    if (found !== undefined) return found;
    if (Date.now() > end) throw new Error("not in time");
    await new Promise((r) => setTimeout(r, 10));
  }
}

async function setup() {
  const sql = await BetterSqlite3Driver.open(":memory:");
  await migrate(sql, migrations);
  // As `cloudhal studio`: the store first, with a slot its rooms attach to (outside writes).
  const slot = new LiveObserverSlot();
  const options: SiteGraphStoreOptions = {
    sql,
    blobs: new MemoryBlobStore(),
    catalog: CATALOG_SUPPORTED,
    live: slot,
  };
  const store = new SiteGraphStore(options);
  const site = (await seedStarterSite(store, { name: "Own", slug: "own-edits" })) as Site;
  await new LiveSettingsStore(sql).save(site.id, "coordination", 0, PEOPLE.ed?.actor.id as string);
  // The starter's terms (a published article needs a primary category).
  const { terms } = (await store.listContentEntries(site.id))[0] as ContentEntry;
  const article = (key: string, slug: string, status: "draft" | "published" = "draft") =>
    store.createContentEntry(
      {
        siteId: site.id,
        collection: "posts",
        slug,
        locale: "en",
        status,
        title: slug,
        body: { format: "markdown", value: "One.\n\nTwo.\n" },
        fields: {},
        tags: [],
        ...(terms ? { terms } : {}),
        author: actorOf(key),
      },
      { writer: { actor: actorOf(key), via: "studio" } },
    );
  live = nodeLive({ store: options });
  slot.attach(liveObserver(live.rooms, sql));
  const app = createApi({
    store,
    live: live.rooms,
    liveHub: live.hub,
    staff: { ownership: PEOPLE_ONLY_OWNERSHIP } as unknown as NonNullable<ApiDeps["staff"]>,
    resolvePrincipal: async (c) => PEOPLE[c.req.header("x-test-user") ?? ""],
  });
  return { sql, store, site, article, app };
}

/** Publishes (or otherwise changes) an article past its room, as a REST save does. */
async function outside(store: SiteGraphStore, id: string, change: Partial<ContentEntry>) {
  const entry = (await store.getContentEntry(id)) as ContentEntry;
  const ed = actorOf("ed");
  return store.updateContentEntry({ ...entry, ...change }, { writer: { actor: ed, via: "api" } });
}

describe("joins with own-only rights (#619)", () => {
  it("give edit on an article REST would let the person update, view on anything else", async () => {
    const { site, article, app, store } = await setup();
    const coraDraft = await article("cora", "cora-draft");
    const coraLive = await article("cora", "cora-live", "published");
    const abeLive = await article("abe", "abe-live", "published");
    const page = ((await store.listPages(site.id))[0] as { id: string }).id;
    const access = async (user: string, kind: string, id: string) => {
      const res = await app.request(`/api/sites/${site.id}/live/${kind}/${id}/join`, {
        method: "POST",
        headers: { "x-test-user": user, "content-type": "application/json" },
        body: JSON.stringify({ fingerprint: EDITOR_SCHEMA_FINGERPRINT }),
      });
      expect(res.status).toBe(200);
      return ((await res.json()) as { access: string }).access;
    };
    // A contributor: their own draft, nobody else's, and never a published one or a page.
    expect(await access("cora", "entry", coraDraft.id)).toBe("edit");
    expect(await access("cora", "entry", abeLive.id)).toBe("view");
    expect(await access("cora", "entry", coraLive.id)).toBe("view");
    expect(await access("cora", "page", page)).toBe("view");
    // An author: their own article in any status, not someone else's draft.
    expect(await access("abe", "entry", abeLive.id)).toBe("edit");
    expect(await access("abe", "entry", coraDraft.id)).toBe("view");
    // Full content:write, as before.
    expect(await access("ed", "entry", coraDraft.id)).toBe("edit");
  });

  it("let a contributor's field set land on their draft, then make them rejoin once it is published", async () => {
    const { site, article, app, store } = await setup();
    const coraDraft = await article("cora", "cora-fields");
    const abeDraft = await article("abe", "abe-fields");
    const base = (id: string) => `/api/sites/${site.id}/live/entry/${id}`;
    const call = (path: string, init: RequestInit = {}) =>
      app.request(path, {
        ...init,
        headers: { "x-test-user": "cora", "content-type": "application/json" },
      });
    /** Cora's fallback connection to an article: her join, the stream, frames up. */
    const connect = async (id: string) => {
      const join = await call(`${base(id)}/join`, {
        method: "POST",
        body: JSON.stringify({ fingerprint: EDITOR_SCHEMA_FINGERPRINT }),
      });
      const { token, access } = (await join.json()) as { token: string; access: string };
      const res = await app.request(`${base(id)}?token=${token}`, {
        headers: { "x-test-user": "cora", accept: "text/event-stream" },
      });
      const reader = (res.body as ReadableStream<Uint8Array>).getReader();
      const frames: Frame[] = [];
      let conn = "";
      let ended = false;
      void (async () => {
        const decoder = new TextDecoder();
        let buffer = "";
        for (;;) {
          const { value, done } = await reader
            .read()
            .catch(() => ({ value: undefined, done: true }));
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          for (let end = buffer.indexOf("\n\n"); end >= 0; end = buffer.indexOf("\n\n")) {
            const lines = buffer.slice(0, end).split("\n");
            buffer = buffer.slice(end + 2);
            const data = lines.find((l) => l.startsWith("data: "))?.slice(6);
            if (data === undefined) continue;
            if (lines.includes("event: connection"))
              conn = (JSON.parse(data) as { conn: string }).conn;
            else frames.push(JSON.parse(data) as Frame);
          }
        }
        ended = true;
      })();
      await until(() => conn || undefined);
      const send = (frame: Record<string, unknown>) =>
        call(`${base(id)}/frames?conn=${conn}`, {
          method: "POST",
          body: JSON.stringify({ schemaVersion: 1, ...frame }),
        });
      await send({ kind: "hello" });
      await until(() => frames.find((f) => f.kind === "welcome"));
      const set = async (field: string, value: unknown, before: unknown) =>
        send({ kind: "fieldSet", field, value, baseHash: await valueHash(before) });
      return { access, frames, send, set, ended: () => ended, cancel: () => reader.cancel() };
    };

    // Her own draft: the set lands, everyone hears it, and the room commits it.
    const mine = await connect(coraDraft.id);
    expect(mine.access).toBe("edit");
    await mine.set("title", "Cora's title", "cora-fields");
    await until(() =>
      mine.frames.find(
        (f) => f.kind === "fieldDelta" && JSON.stringify(f.fields).includes("Cora's title"),
      ),
    );
    await until(async () =>
      ((await store.getContentEntry(coraDraft.id)) as ContentEntry).title === "Cora's title"
        ? true
        : undefined,
    );

    // Someone else's draft: she views, and her set is ignored (no change, no answer).
    const theirs = await connect(abeDraft.id);
    expect(theirs.access).toBe("view");
    await theirs.set("title", "Not hers", "abe-fields");
    await theirs.send({ kind: "hello" });
    await until(() => theirs.frames.filter((f) => f.kind === "welcome").length >= 2 || undefined);
    expect(theirs.frames.some((f) => f.kind === "fieldDelta" || f.kind === "rejected")).toBe(false);
    expect(((await store.getContentEntry(abeDraft.id)) as ContentEntry).title).toBe("abe-fields");
    await theirs.cancel();

    // Published past the room: her next set is refused as REST refuses it, and she rejoins.
    await outside(store, coraDraft.id, { status: "published" });
    await mine.set("title", "After publish", "Cora's title");
    expect(await until(() => mine.frames.find((f) => f.kind === "rejected"))).toMatchObject({
      code: "draft_only",
    });
    await until(() => mine.frames.find((f) => f.kind === "notice" && f.code === "rejoin"));
    await until(() => mine.ended() || undefined);
    const stored = (await store.getContentEntry(coraDraft.id)) as ContentEntry;
    expect(stored.title).toBe("Cora's title");
    // Joined again: a viewer now.
    const again = await connect(coraDraft.id);
    expect(again.access).toBe("view");
    await again.cancel();
  });
});

interface TestPeer extends LivePeer {
  readonly frames: Frame[];
  closed?: number;
}

function peer(): TestPeer {
  const p: TestPeer = {
    frames: [],
    send(text) {
      p.frames.push(JSON.parse(text) as Frame);
      return true;
    },
    close(code) {
      p.closed = code;
    },
  };
  return p;
}

const schema = bodySchema();
const typing = (pos: number, text: string) =>
  stepsFromJSON([
    { stepType: "replace", from: pos, to: pos, slice: { content: [{ type: "text", text }] } },
  ]);

describe("an own grant in the room (#619)", () => {
  /** A tab in an article's room at `bodies`, joined with `own` (as the `/live` join hands it). */
  async function tab(entry: ContentEntry, key: string, own: LiveOwnGrant | undefined) {
    const rooms = (live as NodeLive).memory;
    const target = { room: { siteId: entry.siteId, kind: "entry" as const, nodeId: entry.id } };
    const p = peer();
    const join: LiveJoin = {
      actor: liveActor(PEOPLE[key] as Principal),
      access: "edit",
      jti: crypto.randomUUID(),
      conn: crypto.randomUUID(),
      until: Date.now() + JOIN_TTL_MS,
      coordination: true,
      bodies: true,
      ...(own ? { own } : {}),
    };
    rooms.attach(target, join, p);
    const send = (frame: Record<string, unknown>) =>
      rooms.receive(target, join.conn, JSON.stringify({ schemaVersion: 1, ...frame }));
    send({ kind: "hello", lastSeq: 0 });
    const welcome = await until(() => p.frames.find((f) => f.kind === "welcome"));
    const body = welcome.body as { version: number; doc: unknown };
    const client = new CommitClient(`tab-${key}`, schema.nodeFromJSON(body.doc), body.version);
    const type = (text: string) => {
      client.apply(typing(1, text));
      send({ kind: "steps", ...(client.send() as StepBatch) });
    };
    const at = { siteId: entry.siteId, node: { kind: "entry", id: entry.id }, field: "summary" };
    const claim = () =>
      send({ kind: "claim", scope: [at], intent: "Mine", mode: "soft", ttlSec: 60 });
    const set = async (field: string, value: unknown, before: unknown) =>
      send({ kind: "fieldSet", field, value, baseHash: await valueHash(before) });
    return { peer: p, type, claim, set };
  }
  const draftOf = (entry: ContentEntry): LiveOwnGrant => ({
    level: "draft",
    author: { kind: entry.author.kind, id: entry.author.id },
  });
  const rejoined = async (t: { peer: TestPeer }, code: string) => {
    expect(await until(() => t.peer.frames.find((f) => f.kind === "rejected"))).toMatchObject({
      code,
    });
    await until(() => t.peer.frames.find((f) => f.kind === "notice" && f.code === "rejoin"));
    expect(t.peer.closed).toBe(1012);
  };

  it("takes steps and claims on one's own draft, refuses them after the publish", async () => {
    const { article, store } = await setup();
    const draft = await article("cora", "cora-body");
    const cora = await tab(draft, "cora", draftOf(draft));
    cora.type("A");
    expect(await until(() => cora.peer.frames.find((f) => f.kind === "accepted"))).toMatchObject({
      steps: [expect.anything()],
    });
    cora.claim();
    await until(() => cora.peer.frames.find((f) => f.kind === "claimDelta"));
    expect(cora.peer.frames.some((f) => f.kind === "rejected")).toBe(false);

    await outside(store, draft.id, { status: "published" });
    const steps = await tab(draft, "cora", draftOf(draft));
    steps.type("B");
    await rejoined(steps, "draft_only");
    const claims = await tab(draft, "cora", draftOf(draft));
    claims.claim();
    await rejoined(claims, "draft_only");
    // Nothing of the refused batch reached the article; an editor's steps still do.
    const ed = await tab(draft, "ed", undefined);
    ed.type("E");
    await until(() => ed.peer.frames.find((f) => f.kind === "accepted"));
    expect(ed.peer.frames.some((f) => f.kind === "rejected")).toBe(false);
  });

  it("refuses a grant for an article that is not the person's, and one whose author changed", async () => {
    const { article, store } = await setup();
    const draft = await article("cora", "cora-own");
    // Abe's grant names Abe as the author, but the article is Cora's: every write is refused.
    const abe = await tab(draft, "abe", {
      level: "own",
      author: { kind: "human", id: actorOf("abe").id },
    });
    await abe.set("title", "Abe's", "cora-own");
    await rejoined(abe, "not_own");
    // Abe's own published article under `content:write:own`: fine, until its author changes.
    const mine = await article("abe", "abe-own", "published");
    const own: LiveOwnGrant = { level: "own", author: { kind: "human", id: actorOf("abe").id } };
    const ok = await tab(mine, "abe", own);
    await ok.set("title", "Still mine", "abe-own");
    await until(() => ok.peer.frames.find((f) => f.kind === "fieldDelta"));
    await outside(store, mine.id, { author: actorOf("cora") });
    const after = await tab(mine, "abe", own);
    await after.set("title", "Not any more", "Still mine");
    await rejoined(after, "not_own");
    expect(((await store.getContentEntry(mine.id)) as ContentEntry).title).not.toBe("Not any more");
  });
});
