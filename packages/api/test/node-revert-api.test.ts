/** RFC-0059 §1.6 over REST: a node's history, and restoring a page or an article to a version. */
import {
  PEOPLE_ONLY_OWNERSHIP,
  type Principal,
  type Role,
  roleScopes,
  type Scope,
} from "@cloudhal/agent-runtime";
import type { ContentEntry, Page, SnapshotV1 } from "@cloudhal/core-contracts";
import { SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { createApi } from "../src/app.ts";
import type { StaffService } from "../src/auth.ts";

function person(role: Role, scopes?: Scope[]): Principal {
  const id = `user_${role.padEnd(12, "0").slice(0, 12)}`;
  return {
    actor: { kind: "human", id, name: role },
    scopes: scopes ?? roleScopes(role),
    person: { id, userId: `u-${role}`, role, name: role },
  };
}

const author = person("author");

describe("node history and revert API (RFC-0059 §1.6)", () => {
  let store: SiteGraphStore;
  let app: ReturnType<typeof createApi>;
  let siteId: string;
  let entry: ContentEntry;

  beforeEach(async () => {
    store = new SiteGraphStore({
      sql: await BetterSqlite3Driver.open(":memory:"),
      blobs: new MemoryBlobStore(),
    });
    await store.init();
    siteId = (await seedStarterSite(store, { name: "Revert", slug: "revert" })).id;
    entry = await store.createContentEntry({
      siteId,
      collection: "posts",
      slug: "versions",
      locale: "en",
      status: "draft",
      title: "First title",
      body: { format: "markdown", value: "The first words.\n" },
      fields: {},
      tags: [],
      author: author.actor,
    });
    app = createApi({
      store,
      staff: { ownership: PEOPLE_ONLY_OWNERSHIP } as unknown as StaffService,
      resolvePrincipal: async (c) => {
        const who = c.req.header("x-test-user");
        if (who === "reader") return person("contributor", ["site:read", "content:read"]);
        return who ? person(who as Role) : undefined;
      },
    });
  });

  const snap = () =>
    store.createSnapshot(siteId, { actor: author.actor, reason: "manual", label: "t" });
  const hashIn = (s: SnapshotV1, id: string) => s.nodes.find((n) => n.id === id)?.hash as string;
  const revert = (nodeId: string, body: unknown, who = "editor") =>
    app.request(`/api/sites/${siteId}/nodes/${nodeId}/revert`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-test-user": who },
      body: JSON.stringify(body),
    });
  const history = (nodeId: string, query = "", who = "editor") =>
    app.request(`/api/sites/${siteId}/nodes/${nodeId}/history${query}`, {
      headers: { "x-test-user": who },
    });

  async function twoVersions() {
    const one = await snap();
    const current = await store.updateContentEntry({ ...entry, title: "Second title" });
    await snap();
    return { first: hashIn(one, entry.id), current };
  }

  it("lists a node's history and restores an article's earlier version", async () => {
    const { first, current } = await twoVersions();
    const listed = (await (await history(entry.id, "?limit=1")).json()) as {
      entries: { change: string; hash: string }[];
      cursor?: string;
    };
    expect(listed.entries.map((e) => e.change)).toEqual(["changed"]);
    const older = (await (
      await history(entry.id, `?limit=1&cursor=${encodeURIComponent(listed.cursor as string)}`)
    ).json()) as { entries: { change: string; hash: string }[] };
    expect(older.entries).toEqual([expect.objectContaining({ change: "added", hash: first })]);
    expect((await history(entry.id, "?cursor=nope")).status).toBe(400);

    const res = await revert(entry.id, { hash: first, rev: current.rev });
    expect(res.status).toBe(200);
    const out = (await res.json()) as { entry: ContentEntry; snapshot: { reason: string } };
    expect(out.entry.title).toBe("First title");
    expect(out.entry.rev).toBeGreaterThan(current.rev);
    expect(out.snapshot.reason).toBe("manual");
    expect((await store.getContentEntry(entry.id))?.title).toBe("First title");
  });

  it("restores a page", async () => {
    const page = (await store.listPages(siteId))[0] as Page;
    const one = await snap();
    const edited = await store.updatePage({ ...page, title: "Renamed page" });
    await snap();
    const res = await revert(page.id, { hash: hashIn(one, page.id), rev: edited.rev });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { page: Page }).page.title).toBe(page.title);
  });

  it("refuses stale revisions, unknown hashes, other kinds and deleted nodes", async () => {
    const { first, current } = await twoVersions();
    expect((await revert(entry.id, { hash: first, rev: current.rev - 1 })).status).toBe(409);
    expect((await revert(entry.id, { hash: "a".repeat(64), rev: current.rev })).status).toBe(404);
    expect((await revert(entry.id, { hash: "A".repeat(64), rev: current.rev })).status).toBe(400);
    expect((await revert(entry.id, { hash: first })).status).toBe(400);
    const menu = await store.createMenu({ siteId, key: "history", maxDepth: 1, items: [] });
    const s = await snap();
    const kind = await revert(menu.id, { hash: hashIn(s, menu.id), rev: menu.rev });
    expect(kind.status).toBe(422);
    expect(((await kind.json()) as { message: string }).message).toContain("pages and articles");
    await store.deleteContentEntry(current);
    await snap();
    expect((await revert(entry.id, { hash: first, rev: current.rev })).status).toBe(404);
  });

  it("asks what editing the node asks", async () => {
    const { first, current } = await twoVersions();
    const body = { hash: first, rev: current.rev };
    // Reading the history is reading content; a revert is an edit.
    expect((await history(entry.id, "", "reader")).status).toBe(200);
    expect((await revert(entry.id, body, "reader")).status).toBe(403);
    // A Contributor may not revert someone else's article, nor any page; the Author may.
    expect((await revert(entry.id, body, "contributor")).status).toBe(403);
    const page = (await store.listPages(siteId))[0] as Page;
    const s = await snap();
    const onPage = await revert(page.id, { hash: hashIn(s, page.id), rev: page.rev }, "author");
    expect(onPage.status).toBe(403);
    expect((await revert(entry.id, body, "author")).status).toBe(200);
  });
});
