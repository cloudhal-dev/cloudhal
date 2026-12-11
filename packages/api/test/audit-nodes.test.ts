/**
 * #579 (RFC-0058 phase A): REST content saves record an audit row with the node they changed and
 * the request's channel (`studio` for a person's session, `rest` for a key), so a node's audit
 * query shows people's changes next to agents'. The shared suites check the comment moderation
 * and schedule gate rows on sqlite and D1.
 */
import { AuditLog, type Principal } from "@cloudhal/agent-runtime";
import type { ContentEntry, Menu, Page, Term } from "@cloudhal/core-contracts";
import { SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import { createApi } from "../src/app.ts";
import { audit as commentAudit, oneNode, record } from "../src/routes/comments-audit.ts";

type Json = Record<string, unknown>;
const human = { kind: "human" as const, id: "user_auditnodes01", name: "Nell" };

async function world() {
  const sql = await BetterSqlite3Driver.open(":memory:");
  await migrate(sql, migrations);
  const store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
  await store.init();
  const audit = new AuditLog(sql);
  // A person's session, or the same person with an API key (`rest`).
  const principals: Record<string, Principal> = {
    session: { actor: human, scopes: ["*"] },
    key: { actor: human, scopes: ["*"], keyId: "key_auditnodes01" },
  };
  const app = createApi({
    store,
    audit,
    resolvePrincipal: async (c) => principals[c.req.header("x-test") ?? ""],
  });
  const siteId = (await seedStarterSite(store, { name: "Nodes", slug: "nodes" })).id;
  const call = async (method: string, path: string, json?: unknown, as = "session") => {
    const res = await app.request(`/api/sites/${siteId}${path}`, {
      method,
      headers: {
        "x-test": as,
        ...(json !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
    });
    const raw = await res.text();
    expect(res.status, `${method} ${path}: ${raw.slice(0, 300)}`).toBeLessThan(300);
    return (raw ? JSON.parse(raw) : {}) as Json;
  };
  /** The node's rows, oldest first, as `[tool, channel]`. */
  const history = async (kind: "entry" | "page" | "menu" | "term", id: string) =>
    (await audit.list({ siteId, node: { kind, id } })).reverse().map((r) => [r.tool, r.channel]);
  return { store, audit, siteId, call, history };
}

describe("REST content saves name their node and channel (#579)", () => {
  it("entries: create, update, body patch and delete", async () => {
    const { call, history, audit, siteId } = await world();
    const created = (await call("POST", "/entries", {
      collection: "posts",
      slug: "audited",
      locale: "en",
      status: "draft",
      title: "Audited",
      body: { format: "markdown", value: "First.\n\nSecond.\n" },
      fields: {},
      tags: [],
    })) as unknown as ContentEntry;
    const updated = (await call(
      "PUT",
      `/entries/${created.id}`,
      { ...created, title: "Audited again" },
      "key",
    )) as unknown as ContentEntry;
    const first = updated.body.blocks?.[0]?.id;
    const patched = await call("PATCH", `/entries/${created.id}/body`, {
      rev: updated.rev,
      ops: [{ op: "replace", block: first, markdown: "First, edited." }],
    });
    await call("DELETE", `/entries/${created.id}?rev=${patched.rev as number}&dryRun=1`);
    await call("DELETE", `/entries/${created.id}?rev=${patched.rev as number}`);
    expect(await history("entry", created.id)).toEqual([
      ["create_entry", "studio"],
      ["update_entry", "rest"],
      ["edit_body", "studio"],
      ["delete_entry", "studio"],
    ]);
    const [deleted] = await audit.list({ siteId, tool: "delete_entry" });
    expect(deleted).toMatchObject({
      actor: human,
      decision: "allow",
      outcome: "ok",
      input: { entryId: created.id, rev: patched.rev },
    });
    // ids and revisions only: never the content saved
    expect(JSON.stringify(await audit.list({ siteId }))).not.toContain("First, edited");
  });

  it("pages: create, update, section body patch and delete", async () => {
    const { call, history } = await world();
    const { page } = (await call("POST", "/pages", {
      path: "/audited",
      title: "Audited",
      locale: "en",
      status: "draft",
      sections: [{ id: "sec_audited00001", kind: "richText", format: "markdown", body: "Hi." }],
    })) as unknown as { page: Page };
    const saved = (await call(
      "PUT",
      `/pages/${page.id}`,
      { ...page, title: "Audited again" },
      "key",
    )) as unknown as Page;
    const section = saved.sections[0] as { blocks?: { id: string }[] };
    const patched = await call("PATCH", `/pages/${page.id}/sections/sec_audited00001/body`, {
      rev: saved.rev,
      ops: [{ op: "replace", block: section.blocks?.[0]?.id, markdown: "Hello." }],
    });
    await call("DELETE", `/pages/${page.id}?rev=${patched.rev as number}`);
    expect(await history("page", page.id)).toEqual([
      ["create_page", "studio"],
      ["update_page", "rest"],
      ["edit_body", "studio"],
      ["delete_page", "studio"],
    ]);
  });

  it("menus: create, set, operations and delete, with each write's snapshot", async () => {
    const { call, history, audit, siteId } = await world();
    const { menu } = (await call("POST", "/menus", { key: "audited" })) as unknown as {
      menu: Menu;
    };
    const set = (await call("PUT", `/menus/${menu.id}`, {
      rev: menu.rev,
      items: [{ kind: "url", href: "https://example.com/", labels: { en: "Example" } }],
    })) as unknown as { menu: Menu; snapshot: { id: string } };
    const ops = (await call(
      "POST",
      `/menus/${menu.id}/ops`,
      { rev: set.menu.rev, ops: [{ op: "remove", itemId: set.menu.items[0]?.id }] },
      "key",
    )) as unknown as { menu: Menu };
    await call("DELETE", `/menus/${menu.id}?rev=${ops.menu.rev}`);
    expect(await history("menu", menu.id)).toEqual([
      ["create_menu", "studio"],
      ["set_menu", "studio"],
      ["update_menu", "rest"],
      ["delete_menu", "studio"],
    ]);
    const [row] = await audit.list({ siteId, tool: "set_menu" });
    expect(row).toMatchObject({
      input: { key: "audited", rev: set.menu.rev },
      snapshotId: set.snapshot.id,
    });
  });

  it("terms: create, update and a governance operation", async () => {
    const { call, history, audit, siteId, store } = await world();
    const tag = (await store.listTaxonomies(siteId)).find((t) => t.key === "tag");
    const { term } = (await call("POST", "/terms", {
      taxonomyId: tag?.id,
      slug: "audited",
      labels: { en: { name: "Audited" } },
    })) as unknown as { term: Term };
    const { term: updated } = (await call("PUT", `/terms/${term.id}`, {
      ...term,
      labels: { en: { name: "Audited again" } },
    })) as unknown as { term: Term };
    const renamed = await call(
      "POST",
      `/terms/${term.id}/rename`,
      { slug: "audited-2", rev: updated.rev },
      "key",
    );
    expect(await history("term", term.id)).toEqual([
      ["create_term", "studio"],
      ["update_term", "studio"],
      ["rename_term", "rest"],
    ]);
    const [row] = await audit.list({ siteId, tool: "rename_term" });
    expect(row?.input).toMatchObject({
      termId: term.id,
      opId: (renamed.result as { opId: string }).opId,
    });
  });
});

describe("comment rows name their article (#579)", () => {
  it("records the node a row's input names, and only one", async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    const log = new AuditLog(sql).withChannel("studio");
    const values: Json = { audit: log, actor: human, now: () => new Date("2026-12-11T10:00:00Z") };
    const c = { get: (key: string) => values[key] } as unknown as Parameters<typeof record>[0];
    expect(oneNode([{ nodeId: "entry_a" }, { nodeId: "entry_a" }])).toEqual({
      nodeId: "entry_a",
    });
    expect(oneNode([{ nodeId: "entry_a" }, { nodeId: "entry_b" }])).toEqual({});
    expect(oneNode([])).toEqual({});
    await record(c, "site_a", "comments.reply-edit", { nodeId: "entry_a", commentId: "cmt_1" });
    await record(c, "site_a", "comments.erase", { commenterId: "cmr_1" });
    const [statement] = commentAudit(c, "site_a", "comments.label", { nodeId: "entry_a" });
    if (!statement) throw new Error("no statement");
    await sql.run(statement.sql, statement.params);
    const rows = await new AuditLog(sql).list({ siteId: "site_a" });
    expect(rows.map((r) => [r.tool, r.node, r.channel])).toEqual([
      ["comments.label", { kind: "entry", id: "entry_a" }, "studio"],
      ["comments.erase", undefined, "studio"],
      ["comments.reply-edit", { kind: "entry", id: "entry_a" }, "studio"],
    ]);
    await sql.close();
  });
});
