/**
 * The node set of an import (RFC-0063 §1, #928), on SQLite and Miniflare D1: rows written in chunks
 * are the rows one `INSERT` each wrote, a site of more nodes than a batch has statements lands, and
 * no edit made between the plan and the batch is lost, nor an import that landed called a conflict.
 */
import type { Page, Redirect, Site } from "@cloudhal/core-contracts";
import type { BlobStore, SqlDriver, SqlStatement, SqlValue } from "@cloudhal/storage";
import { createTableReset, onMiniflare } from "@cloudhal/storage/testing";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { GcInProgressError, InvariantError } from "../src/errors.ts";
import { canonicalJson, nodeHash } from "../src/hash.ts";
import { seedStarterSite } from "../src/seed.ts";
import { SiteGraphStore } from "../src/store.ts";
import {
  type CopySiteOptions,
  exportSite,
  importSite,
  type NodeRow,
  type SiteBundleV1,
  SiteChangedError,
} from "../src/sync.ts";
import { MAX_IMPORT_NODES, NODE_CHUNK_BYTES, nodeInserts } from "../src/sync-nodes.ts";
import { prepareImport } from "../src/sync-plan.ts";
import type { StoreFactory } from "../src/testing.ts";
import { D1_LABEL, d1Backend, SQLITE_LABEL, sqliteBackend } from "./store-backends.ts";

const actor = { kind: "human" as const, id: "user_nodes00001" };
const AT = "2026-12-28T00:00:00.000Z";

/** How `importSite` wrote nodes before #928: the reference the chunks are compared with. */
const rowByRow = (rows: readonly NodeRow[]): SqlStatement[] =>
  rows.map((n) => ({
    sql: "INSERT INTO nodes (id, site_id, kind, key, rev, hash, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    params: [
      n.id,
      n.site_id,
      n.kind,
      n.key,
      n.rev,
      n.hash,
      canonicalJson(JSON.parse(n.body)),
      n.created_at,
      n.updated_at,
    ],
  }));

const redirect = (siteId: string, i: number, note = ""): Redirect =>
  ({
    id: `redir_big${String(i).padStart(8, "0")}`,
    schemaVersion: 1,
    siteId,
    rev: 1,
    from: `/old-${i}${note}`,
    to: "/about",
    status: 301,
    match: "exact",
    reason: "manual",
    createdAt: AT,
    updatedAt: AT,
  }) as Redirect;

async function redirectRow(siteId: string, i: number): Promise<NodeRow> {
  const node = redirect(siteId, i);
  return {
    id: node.id,
    site_id: siteId,
    kind: "redirect",
    key: node.from,
    rev: 1,
    hash: await nodeHash(node),
    body: canonicalJson(node),
    created_at: AT,
    updated_at: AT,
  };
}

const isNodeSet = (s: readonly SqlStatement[]) =>
  s.some((x) => x.sql === "DELETE FROM nodes WHERE site_id = ?");

/** What D1 throws when it moves under a request (`testing-handoff.ts`). */
const lost = () =>
  Object.assign(new Error("D1_ERROR: Network connection lost."), {
    cause: new Error("Network connection lost."),
  });

interface Hooks {
  /** Runs instead of each batch that writes the node set; `send` is the real one, `n` counts. */
  batch?: (send: () => Promise<unknown>, n: number) => Promise<unknown>;
  /** Runs after each read of `op_guards`. */
  probed?: () => Promise<void>;
}

/** `sql` with the import's node batch (and its proof's reads) in the test's hands. */
function hooked(sql: SqlDriver, hooks: Hooks): SqlDriver & { sent: number; statements: number } {
  const out = {
    name: sql.name,
    sent: 0,
    statements: 0,
    async get<T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) {
      const row = await sql.get<T>(q, p);
      if (q.includes("FROM op_guards")) await hooks.probed?.();
      return row;
    },
    all: <T extends Record<string, unknown>>(q: string, p?: readonly SqlValue[]) =>
      sql.all<T>(q, p),
    run: (q: string, p?: readonly SqlValue[]) => sql.run(q, p),
    async batch(s: readonly SqlStatement[]) {
      if (!isNodeSet(s)) return sql.batch(s);
      out.sent++;
      out.statements = s.length;
      if (!hooks.batch) return sql.batch(s);
      await hooks.batch(() => sql.batch(s), out.sent);
      return [];
    },
    exec: (q: string) => sql.exec(q),
    close: async () => {},
  };
  return out;
}

function importNodesSuite(label: string, factory: StoreFactory): void {
  describe(`import node set (#928): ${label}`, () => {
    let sql: SqlDriver;
    let blobs: BlobStore;
    let store: SiteGraphStore;
    const reset = createTableReset();

    beforeEach(async () => {
      ({ sql, blobs } = await factory.create());
      store = new SiteGraphStore({ sql, blobs });
      await reset(sql, () => store.init());
    });
    afterAll(() => factory.dispose?.());

    const rowsOf = () =>
      sql.all(`SELECT rowid, id, site_id, kind, key, rev, hash, created_at, updated_at, hex(key) AS k,
        hex(body) AS b, typeof(rev) AS tr, typeof(key) AS tk, typeof(body) AS tb,
        typeof(created_at) AS tc, typeof(updated_at) AS tu FROM nodes ORDER BY rowid`);

    /** Everything an import replaces beside its history. */
    async function working() {
      const tables = {
        nodes: "id",
        site_dirty: "site_id, node_id",
        projects: "id",
        site_hosts: "host",
        asset_refs: "node_id, asset_id, field",
        entry_refs: "source_id, target_id, field",
        entry_list_state: "1, 2",
        entry_list_values: "1, 2, 3",
      };
      const out: Record<string, unknown> = {};
      for (const [t, order] of Object.entries(tables))
        out[t] = await sql.all(`SELECT * FROM ${t} ORDER BY ${order}`);
      return out;
    }

    /** A site with a bundle that differs from it: an older title, one node more. */
    async function world() {
      const site = await seedStarterSite(store, { name: "Guard", slug: "guard" });
      await store.updateSite({
        ...((await store.getSite(site.id)) as Site),
        domains: [{ hostname: "guard.example.com", primary: true }],
      });
      await store.createSnapshot(site.id, { actor, reason: "manual" });
      const bundle = await exportSite({ sql, blobs }, site.id);
      bundle.nodes.push(await redirectRow(site.id, 1));
      await store.updateSite({
        ...((await store.getSite(site.id)) as Site),
        domains: [{ hostname: "newer.example.com", primary: true }],
      });
      const page = (await store.listPages(site.id)).find((p) => p.path === "/about") as Page;
      const entry = (await store.listContentEntries(site.id))[0];
      if (!entry) throw new Error("the starter has no entry");
      return { site, bundle, page, entry };
    }

    /** The import with `meanwhile` run once its node batch is about to be sent. */
    async function race(
      bundle: SiteBundleV1,
      meanwhile: () => Promise<unknown>,
      options: CopySiteOptions = { mode: "replace" },
    ) {
      let expected: unknown;
      const racing = hooked(sql, {
        batch: async (send, n) => {
          if (n === 1) {
            await meanwhile();
            expected = await working();
          }
          return send();
        },
      });
      const error = await importSite({ sql: racing, blobs }, bundle, options).catch(
        (e: unknown) => e,
      );
      return { error, expected, sent: racing.sent };
    }

    it("chunks store the rows one INSERT each stored, byte for byte", async () => {
      const text = (s: string, extra: Partial<NodeRow> = {}, i = 0): NodeRow => ({
        id: `n${i}`,
        site_id: "site_x",
        kind: "k",
        key: `key${i}`,
        rev: i,
        hash: "h",
        body: JSON.stringify({ s }),
        created_at: AT,
        updated_at: AT,
        ...extra,
      });
      const odd = [
        "Türkçe çığ, العربية, 日本語, 👩‍🚀 e\u0301 \u2028\u2029\ufeff",
        `"quoted" 'single' \`tick\` \\ back\\slash \\u0041 \\" {}[],: -- ; ? $[0]`,
        "\u0000\u0001\b\t\n\f\r\u001f\u007f\u0085",
        "lone \ud83d high, \udc00 low",
        "",
      ];
      const rows: NodeRow[] = [
        ...odd.map((s, i) => text(s, {}, i)),
        // The same text in a plain column, which nothing escapes before it is stored.
        ...odd.map((s, i) => text("x", { key: `${i}:${s}`, updated_at: s }, 10 + i)),
        text("numbers", { body: '{"b":1e21,"a":[-0,0.1,1e-7,9007199254740993,null,true]}' }, 20),
        text("rev", { rev: 2 ** 31 + 7 }, 21),
        // Nothing checks a bundle's timestamp columns: a number is stored as it was.
        text("timestamp", { created_at: 5 as unknown as string }, 22),
        // Two chunks' worth, a row of its own statement, and one after it.
        ...Array.from({ length: 5 }, (_, i) => text("ü".repeat(200_000), {}, 30 + i)),
        text("z".repeat(NODE_CHUNK_BYTES), {}, 40),
        text("last", {}, 41),
      ];
      await sql.batch(rowByRow(rows));
      const before = await rowsOf();
      expect(before).toHaveLength(rows.length);
      await sql.run("DELETE FROM nodes");
      const statements = nodeInserts(rows);
      await sql.batch(statements);
      expect(await rowsOf()).toEqual(before);
      // Lone surrogates in a column, a NUL there, the numeric timestamp and the large row alone.
      expect(statements.filter((s) => s.params?.length === 10)).toHaveLength(4);
      for (const s of statements)
        if (s.params?.length === 1)
          expect(new TextEncoder().encode(String(s.params[0])).length).toBeLessThanOrEqual(
            NODE_CHUNK_BYTES,
          );
      // A NULL column is refused either way (every column is NOT NULL).
      const none = [text("none", { updated_at: null as unknown as string }, 50)];
      for (const write of [rowByRow(none), nodeInserts(none)])
        await expect(sql.batch(write)).rejects.toThrow(/NOT NULL constraint failed: nodes/);
    });

    it("1,500 nodes land in one batch, as the same rows", async () => {
      const site = await seedStarterSite(store, { name: "Large", slug: "large" });
      await store.createSnapshot(site.id, { actor, reason: "manual" });
      const bundle = await exportSite({ sql, blobs }, site.id);
      for (let i = 0; i < 1500; i++) bundle.nodes.push(await redirectRow(site.id, i));
      const seen = hooked(sql, {});
      const result = await importSite({ sql: seen, blobs }, bundle, { mode: "replace" });
      expect(result.nodes.inserted).toBe(bundle.nodes.length);
      expect(seen.sent).toBe(1);
      expect(seen.statements).toBeLessThan(40);
      const chunked = await rowsOf();
      await sql.run("DELETE FROM nodes");
      const legacy = rowByRow(bundle.nodes);
      for (let i = 0; i < legacy.length; i += 500) await sql.batch(legacy.slice(i, i + 500));
      expect(chunked).toEqual(await rowsOf());
      // Again: the guard now covers the 1,500, and nothing changed.
      expect((await importSite({ sql, blobs }, bundle)).nodes.unchanged).toBe(true);
      const again = await importSite(
        { sql, blobs },
        { ...bundle, nodes: bundle.nodes.slice(0, -1) },
        { mode: "replace" },
      );
      expect(again.nodes).toEqual({
        inserted: bundle.nodes.length - 1,
        deleted: bundle.nodes.length,
        unchanged: false,
      });
    });

    it("an edit, a create and a delete between plan and batch each refuse the import and stay", async () => {
      const { site, bundle, page, entry } = await world();
      const cases: [string, () => Promise<string>][] = [
        ["edit", async () => (await store.updatePage({ ...page, title: "Edited meanwhile" })).id],
        [
          "create",
          async () => (await store.createRedirect({ ...redirect(site.id, 9, "-new") })).id,
        ],
        [
          "delete",
          async () => {
            await store.deleteContentEntry(entry);
            return entry.id;
          },
        ],
      ];
      for (const [name, change] of cases) {
        let id = "";
        const { error, expected, sent } = await race(bundle, async () => {
          id = await change();
        });
        expect(error, name).toBeInstanceOf(SiteChangedError);
        const { code, details, message } = error as SiteChangedError;
        expect(code).toBe("site_changed");
        expect(details, name).toEqual({ siteId: site.id, nodes: [id], total: 1 });
        expect(message).toContain("run it again");
        expect(sent, name).toBe(1);
        // Nodes, project, hosts, references and list values: as the other writer left them.
        expect(await working(), name).toEqual(expected);
      }
      expect((await store.getPage(page.id))?.title).toBe("Edited meanwhile");
      // Run again, it plans against those changes and replaces them, as asked.
      await importSite({ sql, blobs }, bundle, { mode: "replace" });
      expect((await store.getPage(page.id))?.title).toBe(page.title);
    });

    it("a delete with a create, and a node moved back to its content, are changes too", async () => {
      const { site, bundle, page } = await world();
      // As many nodes as planned, but not the same ones.
      const swapped = await race(bundle, async () => {
        const made = await store.createRedirect({ ...redirect(site.id, 9, "-swap") });
        await sql.run("DELETE FROM nodes WHERE id = ?", [page.id]);
        return made;
      });
      expect((swapped.error as SiteChangedError).details.total).toBe(2);
      expect(await working()).toEqual(swapped.expected);
      // An edit undone by hand has the old content at a later rev: a writer holds that rev.
      const home = (await store.listPages(site.id)).find((p) => p.path === "/") as Page;
      const undone = await race(bundle, async () => {
        const edited = await store.updatePage({ ...home, title: "x" });
        await store.updatePage({ ...edited, title: home.title });
      });
      expect((undone.error as SiteChangedError).details.nodes).toEqual([home.id]);
    });

    it("another import that lands first is not overwritten, though a node keeps its rev", async () => {
      const { bundle, page } = await world();
      const now = await exportSite({ sql, blobs }, bundle.siteId);
      const theirs = {
        ...now,
        nodes: await Promise.all(
          now.nodes.map(async (n) => {
            if (n.id !== page.id) return n;
            const body = { ...page, title: "Theirs" };
            return { ...n, body: canonicalJson(body), hash: await nodeHash(body) };
          }),
        ),
      };
      const { error, expected } = await race(bundle, () =>
        importSite({ sql, blobs }, theirs, { mode: "replace" }),
      );
      expect((error as SiteChangedError).details.nodes).toEqual([page.id]);
      expect(await store.getPage(page.id)).toMatchObject({ title: "Theirs", rev: page.rev });
      expect(await working()).toEqual(expected);
    });

    it("a site created or published meanwhile is not overwritten; details are capped", async () => {
      const { site, bundle } = await world();
      const published = await race(bundle, async () => {
        const snap = await store.createSnapshot(site.id, { actor, reason: "publish" });
        await store.publish((await store.getSite(site.id)) as Site, snap.id);
      });
      expect((published.error as SiteChangedError).details.nodes).toEqual([site.id]);
      expect((await store.getSite(site.id))?.publishedSnapshotId).toBeDefined();

      const rows = await sql.all<NodeRow>("SELECT * FROM nodes ORDER BY id");
      await sql.batch([
        { sql: "DELETE FROM nodes" },
        { sql: "DELETE FROM site_hosts" },
        { sql: "DELETE FROM projects" },
      ]);
      const more = await Promise.all(Array.from({ length: 60 }, (_, i) => redirectRow(site.id, i)));
      const arrived = await race(bundle, () => sql.batch(nodeInserts([...rows, ...more])), {});
      const { details, message } = arrived.error as SiteChangedError;
      expect(details.total).toBe(rows.length + 60);
      expect(details.nodes).toHaveLength(50);
      // `cloudhal import` cuts a reason at 400 characters.
      expect(message.length).toBeLessThan(400);
      expect(await working()).toEqual(arrived.expected);
      expect(await sql.all("SELECT * FROM projects")).toEqual([]);
    });

    it("with `base`, an edit made before the plan is refused too", async () => {
      const { bundle, page, site } = await world();
      const base = await store.currentNodeRefs(site.id);
      const edited = await store.updatePage({ ...page, title: "Before the plan" });
      const snapshots = () => sql.get("SELECT count(*) AS n FROM snapshots");
      const had = await snapshots();
      await expect(
        importSite({ sql, blobs }, bundle, { mode: "replace", base }),
      ).rejects.toMatchObject({ code: "site_changed", details: { nodes: [page.id] } });
      expect(await store.getPage(page.id)).toEqual(edited);
      expect(await snapshots()).toEqual(had);
      const now = await store.currentNodeRefs(site.id);
      await importSite({ sql, blobs }, bundle, { mode: "replace", base: now });
    });

    it("another guard's or constraint's failure is reported as itself", async () => {
      const { site, bundle } = await world();
      // A failure of the sweep's guard column inside the batch (the squash's pointer guard).
      const gc = await race({ ...bundle, nodes: await pointing(bundle, site.id) }, async () => {
        await sql.run(
          "UPDATE snapshots SET body = json_set(body, '$.squashedInto', 'snap_other0000001') WHERE site_id = ?",
          [site.id],
        );
      });
      expect(gc.error).toBeInstanceOf(GcInProgressError);
      expect(gc.error).not.toBeInstanceOf(InvariantError);
      expect(await working()).toEqual(gc.expected);
      // Another site took a node id the bundle brings.
      const taken = await race(bundle, async () => {
        const row = await redirectRow("site_elsewhere01", 1);
        await sql.batch(nodeInserts([row]));
      });
      expect(taken.error).not.toBeInstanceOf(InvariantError);
      expect(String((taken.error as Error).message)).toMatch(/UNIQUE constraint failed: nodes\.id/);
      expect(await working()).toEqual(taken.expected);
    });

    /** `bundle`'s nodes with the site node pointing at its only snapshot. */
    async function pointing(bundle: SiteBundleV1, siteId: string): Promise<NodeRow[]> {
      const published = bundle.snapshots[0]?.id as string;
      return Promise.all(
        bundle.nodes.map(async (n) => {
          if (n.id !== siteId) return n;
          const body = { ...(JSON.parse(n.body) as Site), publishedSnapshotId: published };
          return { ...n, body: canonicalJson(body), hash: await nodeHash(body) };
        }),
      );
    }

    it("after a transient error, a batch that landed is a success, whatever came after it", async () => {
      const { site, bundle } = await world();
      const replace = (hooks: Hooks) => {
        const through = hooked(sql, hooks);
        return {
          through,
          done: importSite({ sql: through, blobs }, bundle, { mode: "replace" }),
        };
      };
      const about = async () =>
        (await store.listPages(site.id)).find((p) => p.path === "/about") as Page;
      const diverge = async () => store.updatePage({ ...(await about()), title: "Diverged" });

      // Only its answer was lost.
      await diverge();
      let run = replace({
        batch: async (send) => {
          await send();
          throw lost();
        },
      });
      expect((await run.done).nodes.unchanged).toBe(false);
      expect(run.through.sent).toBe(1);
      expect((await about()).title).not.toBe("Diverged");

      // The same, and someone edited the imported site before it was looked for: their edit stays.
      await diverge();
      run = replace({
        batch: async (send) => {
          await send();
          await store.updatePage({ ...(await about()), title: "After it landed" });
          throw lost();
        },
      });
      await run.done;
      expect((await about()).title).toBe("After it landed");

      // It never arrived: once more.
      run = replace({ batch: (send, n) => (n === 1 ? Promise.reject(lost()) : send()) });
      await run.done;
      expect(run.through.sent).toBe(2);
      expect((await about()).title).not.toBe("After it landed");

      // It landed just after it was looked for: the second one meets its nodes, not an edit.
      await diverge();
      let late: (() => Promise<unknown>) | undefined;
      run = replace({
        batch: (send, n) => {
          if (n > 1) return send();
          late = send;
          return Promise.reject(lost());
        },
        probed: async () => {
          const send = late;
          late = undefined;
          await send?.();
        },
      });
      await run.done;
      expect(run.through.sent).toBe(2);
      expect((await about()).title).not.toBe("Diverged");
    });

    it("after a transient error that lost the batch, an edit is still refused", async () => {
      const { bundle, page } = await world();
      const through = hooked(sql, {
        batch: async (send, n) => {
          if (n > 1) return send();
          await store.updatePage({ ...page, title: "Meanwhile" });
          throw lost();
        },
      });
      await expect(
        importSite({ sql: through, blobs }, bundle, { mode: "replace" }),
      ).rejects.toMatchObject({ code: "site_changed", details: { nodes: [page.id] } });
      expect((await store.getPage(page.id))?.title).toBe("Meanwhile");
      // Two in a row: D1's own error, never a conflict.
      const down = hooked(sql, { batch: () => Promise.reject(lost()) });
      const error = await importSite({ sql: down, blobs }, bundle, { mode: "replace" }).catch(
        (e: unknown) => e,
      );
      expect(error).not.toBeInstanceOf(InvariantError);
      expect((error as Error).message).toContain("Network connection lost");
    });

    it("the guard is the batch's front, and its statements stay few at the node limit", async () => {
      const { bundle } = await world();
      const { writes } = await prepareImport({ sql, blobs }, bundle, { mode: "replace" });
      expect(writes.batch[0]?.sql).toMatch(/^INSERT INTO op_guards/);
      expect(writes.batch[1]?.sql).toMatch(/^INSERT INTO op_guards/);
      // 50,000 nodes of the longest ids: about 6 MB of ids and hashes.
      expect(Math.ceil((MAX_IMPORT_NODES * 120) / NODE_CHUNK_BYTES)).toBeLessThan(10);
    });
  });
}

importNodesSuite(SQLITE_LABEL, sqliteBackend(false));
onMiniflare(D1_LABEL, () => importNodesSuite(D1_LABEL, d1Backend()));
