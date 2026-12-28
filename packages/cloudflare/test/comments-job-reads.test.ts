/**
 * #923: what the hourly comments job reads. On a generated site it gets entry fields, never an
 * entry's body, a page at a time, and reports and queues what the rules say for every entry.
 */
import {
  type CommentSettings,
  collectionEnabled,
  ID_PREFIX,
  newCommentsId,
  threadClosesAt,
} from "@cloudhal/comments";
import { SqlCommentStore } from "@cloudhal/comments/sql";
import { SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { MemoryBlobStore, type SqlDriver } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { expect, it } from "vitest";
import { runCommentsHourly } from "../src/comments.ts";
import { ENTRY_FIELDS_PER_READ, publishedEntryFields } from "../src/comments-entries.ts";

type ContentEntry = Awaited<ReturnType<SiteGraphStore["listContentEntries"]>>[number];

const NOW = new Date("2026-12-28T12:17:00.000Z");
const DAY = 86_400_000;
const MARK = "body-text-the-job-never-reads";
const editor = { kind: "human" as const, id: "user_editor00001", name: "Ayşe" };
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const entryId = (i: number) => `entry_gen${String(i).padStart(7, "0")}`;

interface Read {
  readonly sql: string;
  readonly rows: number;
  readonly answer: string;
}

/** `inner`, keeping the text of every answer. */
function recording(inner: SqlDriver, reads: Read[]): SqlDriver {
  return new Proxy(inner, {
    get(target, name) {
      const value = Reflect.get(target, name, target);
      if (typeof value !== "function") return value;
      if (name !== "all" && name !== "get") return value.bind(target);
      return async (sql: string, params?: never) => {
        const result = await value.call(target, sql, params);
        const rows = Array.isArray(result) ? result.length : result ? 1 : 0;
        reads.push({ sql, rows, answer: JSON.stringify(result ?? null) });
        return result;
      };
    },
  });
}
const bytes = (reads: readonly Read[]) =>
  reads.reduce((n, r) => n + Buffer.byteLength(r.answer), 0);

/**
 * A site of `count` generated entries with long bodies. Collections, statuses, dates and shared
 * creation times vary, so that pages end inside a run of equal `created_at`.
 */
async function generated(count: number) {
  const sql = await BetterSqlite3Driver.open(":memory:");
  const graph = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
  await graph.init();
  const siteId = (await seedStarterSite(graph, { name: "Reads", slug: "reads" })).id;
  const base = (await graph.listContentEntries(siteId))[0] as ContentEntry;
  const text = `${MARK} `.repeat(350); // about 10 KB
  for (let from = 0; from < count; from += 200) {
    const statements = [];
    for (let i = from; i < Math.min(count, from + 200); i++) {
      const { publishedAt: _, translation: __, ...rest } = base;
      const entry: ContentEntry = {
        ...rest,
        id: entryId(i),
        slug: `gen-${i}`,
        collection: ["posts", "notes", "events", "off"][i % 4] as string,
        status: i % 7 === 0 ? "draft" : "published",
        body: { format: "markdown", value: text },
        // posts close after 90 days, notes after 10: some of each did in the last hour
        ...(i % 11 === 0
          ? {}
          : { publishedAt: ago((i % 4 === 1 ? 10 : 90) * DAY + (i % 180) * 60_000) }),
      };
      const at = ago((count - Math.floor(i / 30)) * 60_000);
      statements.push({
        sql: "INSERT INTO nodes (id, site_id, kind, key, rev, hash, body, created_at, updated_at) VALUES (?, ?, 'contentEntry', ?, 1, ?, ?, ?, ?)",
        params: [entry.id, siteId, `gen:${i}`, `h${i}`, JSON.stringify(entry), at, at],
      });
    }
    await sql.batch(statements);
  }
  const store = new SqlCommentStore(sql, { now: () => NOW });
  await store.putSettings(
    siteId,
    {
      enabled: true,
      collections: {
        posts: { enabled: true },
        notes: { enabled: true, closeAfterDays: 10 },
        events: { enabled: true, closeAfterDays: null },
        off: { enabled: false },
      },
    },
    0,
    editor.id,
  );
  const thread = (i: number, t: { mode: "default" | "open" | "closed"; closesAt?: string }) =>
    store.putThread(siteId, entryId(i), { closesAt: null, ...t }, 0, editor.id, { purge: null });
  await thread(2, { mode: "default", closesAt: ago(30 * 60_000) }); // events: only by its own date
  await thread(6, { mode: "default", closesAt: ago(3 * 60 * 60_000) });
  await thread(5, { mode: "closed" });
  await thread(4, { mode: "open" });
  return { sql, graph, siteId, store };
}
type Generated = Awaited<ReturnType<typeof generated>>;

const comment = async (g: Generated, nodeId: string) => {
  const id = newCommentsId(ID_PREFIX.comment);
  await g.store.submit(g.siteId, {
    id,
    nodeId,
    name: "Mehmet",
    text: "A comment",
    status: "pending",
    labels: [],
    ipHmac: null,
    challengeId: null,
    proof: "pow",
    createdAt: NOW.toISOString(),
  });
  return id;
};

/** The rule over whole entries, as the job read them before #923. */
async function closedInTheLastHour(g: Generated, settings: CommentSettings) {
  const threads = new Map((await g.store.threads(g.siteId)).map((t) => [t.nodeId, t]));
  const out: string[] = [];
  for (const e of await g.graph.listContentEntries(g.siteId)) {
    const thread = threads.get(e.id);
    if (e.status !== "published" || !collectionEnabled(settings, e.collection)) continue;
    if (thread?.mode === "closed" || thread?.mode === "hidden") continue;
    const entry = { nodeId: e.id, collection: e.collection, publishedAt: e.publishedAt ?? null };
    const at = Date.parse(threadClosesAt(settings, entry, thread) ?? "");
    if (at <= NOW.getTime() && at > NOW.getTime() - 65 * 60_000)
      out.push(`cloudhal-comments-${e.id}`);
  }
  return out.sort();
}

it("reads entry fields in pages, never a body, and finds the same threads and deleted entries", async () => {
  const count = 3600;
  const g = await generated(count);
  const kept = await comment(g, entryId(1));
  const orphan = await comment(g, "entry_gone00000001");
  await g.sql.run(
    `INSERT INTO node_history (site_id, node_id, snapshot_id, kind, change, rev, hash, reason, actor, created_at)
     VALUES (?, ?, 'snap_gone00000001', 'contentEntry', 'removed', 1, '', 'manual', '{}', ?)`,
    [g.siteId, "entry_gone00000001", ago(31 * DAY)],
  );
  const expected = await closedInTheLastHour(g, await g.store.settings(g.siteId));
  expect(expected.length).toBeGreaterThan(100);
  expect(expected).toContain(`cloudhal-comments-${entryId(2)}`);

  const before: Read[] = [];
  await new SiteGraphStore({
    sql: recording(g.sql, before),
    blobs: new MemoryBlobStore(),
  }).listContentEntries(g.siteId);

  const reads: Read[] = [];
  const sql = recording(g.sql, reads);
  const report = await runCommentsHourly({
    graph: new SiteGraphStore({ sql, blobs: new MemoryBlobStore() }),
    store: new SqlCommentStore(sql, { now: () => NOW }),
    now: NOW,
  });

  expect(report).toMatchObject({ sites: 1, closed: expected.length, deletedEntries: 1 });
  expect((await g.store.purgeQueue.queued(g.siteId)).map((r) => r.tag).sort()).toEqual(expected);
  expect(await g.store.get(g.siteId, orphan)).toBeNull();
  expect(await g.store.get(g.siteId, kept)).not.toBeNull();

  expect(reads.filter((r) => r.answer.includes(MARK))).toEqual([]);
  const fields = reads.filter((r) => r.sql.includes("$.publishedAt"));
  // 3 in 4 entries are of an enabled collection and 6 in 7 are published: about 2,300 rows
  expect(fields).toHaveLength(2);
  expect(Math.max(...reads.map((r) => r.rows))).toBeLessThanOrEqual(ENTRY_FIELDS_PER_READ);
  expect(bytes(before)).toBeGreaterThan(count * 10_000);
  expect(bytes(reads) / count).toBeLessThan(150);
});

it("pages through equal creation times without missing or repeating an entry", async () => {
  const g = await generated(200);
  const all = (await g.graph.listContentEntries(g.siteId)).filter(
    (e) => e.status === "published" && ["posts", "notes"].includes(e.collection),
  );
  for (const perRead of [1, 7, all.length, 1000]) {
    const reads: Read[] = [];
    const seen = [];
    const sql = recording(g.sql, reads);
    for await (const page of publishedEntryFields(sql, g.siteId, ["posts", "notes"], perRead))
      seen.push(...page);
    expect(seen).toEqual(
      all.map((e) => ({
        nodeId: e.id,
        collection: e.collection,
        publishedAt: e.publishedAt ?? null,
      })),
    );
    expect(reads).toHaveLength(Math.floor(all.length / perRead) + 1);
  }
});

it("reads no entry when no thread can close by time", async () => {
  const g = await generated(20);
  const settings = await g.store.settings(g.siteId);
  await g.sql.run("DELETE FROM comment_threads", []);
  await g.store.putSettings(
    g.siteId,
    { enabled: true, closeAfterDays: null, collections: { posts: { enabled: true } } },
    settings.rev,
    editor.id,
  );
  const reads: Read[] = [];
  const sql = recording(g.sql, reads);
  const graph = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
  const report = await runCommentsHourly({ graph, store: new SqlCommentStore(sql), now: NOW });
  expect(report.closed).toBe(0);
  expect(reads.filter((r) => r.sql.includes("contentEntry"))).toEqual([]);
});
