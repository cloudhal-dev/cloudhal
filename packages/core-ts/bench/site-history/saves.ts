/**
 * One save as an MCP tool makes it: read the article, write it, then take the automatic snapshot.
 * The article write is the product's in every arm; the snapshot is what differs:
 *
 * - `before`: the snapshot as the product took it until #942 (`before.ts`).
 * - `today`: the product's, `SiteGraphStore.recordSave` over D1.
 * - `patched`: the same with `CLOUDHAL_DIRTY_SET` on (#944).
 * - `object`: RFC-0059 §7. The caller sends the marked refs to `SiteHistory.record`, then deletes
 *   the rows it sent where their hash is still the one it sent.
 * - `dirty-d1`: the same marked refs, patched into the newest tree in D1. One batch writes the
 *   snapshot and drops the marks, guarded on the parent still being the newest; a miss tries again.
 *
 * The marks are the product's own (#941).
 */
import type { Actor, ContentEntry } from "@cloudhal/core-contracts";
import type { SqlDriver, SqlStatement } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { ConflictError } from "../../src/errors.ts";
import { SiteGraphStore } from "../../src/index.ts";
import { putNodeBody } from "../../src/node-bodies.ts";
import { utf8Bytes } from "../../src/snapshot-tree.ts";
import { snapshotBefore } from "./before.ts";
import { type Counts, meteredBlobs, meteredD1, pause, zeroCounts } from "./meter.ts";
import type { BenchEnv } from "./object.ts";
import { type Dirty, patchHead, type RecordInput, readHead, recordStatements } from "./patch.ts";

export const ARMS = ["before", "today", "patched", "dirty-d1", "object"] as const;
export type Arm = (typeof ARMS)[number];

export const ACTOR: Actor = { kind: "agent", id: "agt_benchagent01", name: "bench" };
const PERSON: Actor = { kind: "human", id: "user_benchperson01", name: "bench person" };
export const LABEL = `update_entry by ${ACTOR.name}`;

/** What a tool's automatic snapshot asks for. */
const snapshotBy = (actor: Actor) =>
  ({ actor, reason: "agentMutation", label: `update_entry by ${actor.name}` }) as const;

const agentOf = (o: { readonly agent?: number }): Actor => ({
  ...ACTOR,
  id: `agt_benchagent${String(1 + (o.agent ?? 0)).padStart(2, "0")}`,
});

export interface SaveInput {
  readonly arm: Arm;
  readonly siteId: string;
  readonly entryId: string;
  /** Which agent saves: each has a name of its own, so a save knows its marks. */
  readonly agent?: number;
  /** Only the article's write, or only the snapshot after it; both when left out. */
  readonly phase?: "write" | "snapshot";
  /** Added before each call that would cross the network. */
  readonly rttMs?: number;
  readonly unguarded?: boolean;
}

export interface SaveResult {
  /** Article writes refused by the compare-and-swap (another agent got there first). */
  readonly conflicts: number;
  readonly write: Counts;
  readonly history: Counts;
}

/** Tries of a refused write before the save gives up. */
const MAX_TRIES = 100;

interface Side {
  readonly sql: SqlDriver;
  readonly store: SiteGraphStore;
  readonly counts: Counts;
}

export function side(env: BenchEnv, rttMs = 0, actor: Actor = ACTOR, dirtySet = false): Side {
  const counts = zeroCounts();
  const sql = env.SQL ?? new D1Driver(meteredD1(env.DB, counts, rttMs));
  const store = new SiteGraphStore({ sql, blobs: meteredBlobs(counts, rttMs), actor, dirtySet });
  return { sql, counts, store };
}

/** The article with its first line moved on by one. */
function edited(entry: ContentEntry): ContentEntry {
  const body = entry.body as { format: "markdown"; value: string };
  const cut = body.value.indexOf("\n");
  return {
    ...entry,
    title: `Entry, revision ${entry.rev + 1}`,
    body: { ...entry.body, value: `Revision ${entry.rev + 1}.${body.value.slice(cut)}` },
  } as ContentEntry;
}

async function writeEntry(store: SiteGraphStore, id: string): Promise<number> {
  for (let conflicts = 0; ; conflicts++) {
    const entry = await store.getContentEntry(id);
    if (!entry) throw new Error(`bench: no entry ${id}`);
    try {
      await store.updateContentEntry(edited(entry));
      return conflicts;
    } catch (e) {
      if (!(e instanceof ConflictError) || conflicts >= MAX_TRIES) throw e;
    }
  }
}

type DirtyRow = {
  id: string;
  marked: string;
  kind: string | null;
  rev: number;
  hash: string;
  body: string;
  site_rev: number;
};

interface DirtySet {
  readonly input: RecordInput;
  /** `[node id, hash]` as marked: what the delete is guarded on. */
  readonly sent: readonly (readonly [string, string])[];
}

const READ_DIRTY = `SELECT d.node_id AS id, d.hash AS marked, n.kind, n.rev, n.hash, n.body,
  (SELECT rev FROM nodes WHERE id = d.site_id) AS site_rev
FROM site_dirty d LEFT JOIN nodes n ON n.id = d.node_id WHERE d.site_id = ? AND d.node_id <> '*' LIMIT 200`;

const DROP_DIRTY = `DELETE FROM site_dirty WHERE site_id = ? AND (node_id, hash) IN
  (SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?))`;

/**
 * The marked refs, their bodies put in the blob store first (as `create` does). Every agent's marks,
 * as the RFC has it: under load one snapshot carries several saves, under one caller's name.
 */
async function readDirty(s: Side, o: SaveInput): Promise<DirtySet> {
  const startedAt = new Date().toISOString();
  const rows = await s.sql.all<DirtyRow>(READ_DIRTY, [o.siteId]);
  const blobs = s.store.blobs;
  await Promise.all(
    rows.map((r) => (r.kind ? putNodeBody(blobs, o.siteId, r.hash, r.body) : undefined)),
  );
  const dirty = rows.map(
    (r): Dirty => ({
      id: r.id,
      ref: r.kind ? [r.id, r.kind as "contentEntry", r.rev, r.hash, utf8Bytes(r.body)] : null,
    }),
  );
  return {
    input: {
      siteId: o.siteId,
      siteRev: rows[0]?.site_rev ?? 0,
      actor: ACTOR,
      label: LABEL,
      startedAt,
      dirty,
      ...(o.unguarded ? { unguarded: true } : {}),
    },
    sent: rows.map((r) => [r.id, r.hash ?? r.marked] as const),
  };
}

async function recordInObject(env: BenchEnv, s: Side, o: SaveInput): Promise<void> {
  await sendDirty(env, s, o, await readDirty(s, o));
}

async function sendDirty(env: BenchEnv, s: Side, o: SaveInput, set: DirtySet): Promise<void> {
  const { input, sent } = set;
  const { counts } = s;
  counts.objectCalls++;
  await pause(o.rttMs ?? 0);
  const stub = env.HISTORY.get(env.HISTORY.idFromName(o.siteId));
  const r = await stub.record(input);
  counts.objectRead += r.read;
  counts.objectWritten += r.written;
  if (sent.length > 0) await s.sql.run(DROP_DIRTY, [o.siteId, JSON.stringify(sent)]);
}

async function recordInD1(s: Side, o: SaveInput): Promise<void> {
  for (let i = 0; i < MAX_TRIES; i++) {
    const [{ input, sent }, head] = await Promise.all([readDirty(s, o), readHead(s.sql, o.siteId)]);
    if (!head) throw new Error("bench: the site has no snapshot");
    if (sent.length === 0) return; // another agent's snapshot holds this save
    const patched = await patchHead(s.sql, head, input);
    const drop = { sql: DROP_DIRTY, params: [o.siteId, JSON.stringify(sent)] };
    if (patched.tree.root === head.root) {
      await s.sql.run(drop.sql, drop.params);
      return;
    }
    const createdAt = new Date().toISOString();
    const w = recordStatements(input, head, patched, { createdAt, onHead: true });
    const [first] = await s.sql.batch([
      ...w.statements,
      {
        sql: `${DROP_DIRTY} AND EXISTS (SELECT 1 FROM snapshots WHERE id = ?)`,
        params: [...drop.params, w.id],
      },
    ]);
    if (first?.changes === 1) return;
    s.counts.retries++;
  }
  throw new Error(`bench: no snapshot after ${MAX_TRIES} tries`);
}

async function takeSnapshot(env: BenchEnv, s: Side, o: SaveInput): Promise<void> {
  if (o.arm === "object") return recordInObject(env, s, o);
  if (o.arm === "dirty-d1") return recordInD1(s, o);
  const input = snapshotBy(agentOf(o));
  if (o.arm === "before") await snapshotBefore(s.store, o.siteId, input);
  else await s.store.recordSave(o.siteId, input);
}

export async function save(env: BenchEnv, o: SaveInput): Promise<SaveResult> {
  const write = side(env, o.rttMs, agentOf(o));
  const conflicts = o.phase === "snapshot" ? 0 : await writeEntry(write.store, o.entryId);
  const history = side(env, o.rttMs, agentOf(o), o.arm === "patched");
  if (o.phase !== "write") await takeSnapshot(env, history, o);
  return { conflicts, write: write.counts, history: history.counts };
}

/**
 * A caller whose call is slow: it reads the site (`before`, `today`) or the marks (`object`) after the first
 * save of an article, a second save is written and recorded meanwhile, and then the slow call lands
 * with the older version.
 */
export async function lateCall(
  env: BenchEnv,
  o: {
    readonly arm: "before" | "today" | "object";
    readonly siteId: string;
    readonly entryId: string;
    readonly unguarded?: boolean;
  },
): Promise<void> {
  const save1: SaveInput = { ...o };
  const slow = side(env);
  await writeEntry(slow.store, o.entryId);
  if (o.arm !== "object") {
    const sql = beforeSnapshot(slow.sql, async () => void (await save(env, save1)));
    const store = new SiteGraphStore({ sql, blobs: slow.store.blobs });
    if (o.arm === "before") await snapshotBefore(store, o.siteId, snapshotBy(ACTOR));
    else await store.createSnapshot(o.siteId, snapshotBy(ACTOR));
    return;
  }
  const old = await readDirty(slow, save1);
  await save(env, save1);
  await sendDirty(env, slow, save1, old);
}

/** `sql`, with `meanwhile` run once just before the first batch that writes a snapshot. */
function beforeSnapshot(sql: SqlDriver, meanwhile: () => Promise<void>): SqlDriver {
  let waiting = true;
  return {
    name: sql.name,
    get: (q, p) => sql.get(q, p),
    all: (q, p) => sql.all(q, p),
    run: (q, p) => sql.run(q, p),
    batch: async (statements: readonly SqlStatement[]) => {
      if (waiting && statements[0]?.sql.startsWith("INSERT INTO snapshots")) {
        waiting = false;
        await meanwhile();
      }
      return sql.batch(statements);
    },
    exec: (q) => sql.exec(q),
    close: () => sql.close(),
  };
}

/**
 * A person publishes while the agents save: a snapshot made to be published, then the pointer. The
 * pointer is a compare-and-swap on the site, which no save here writes.
 */
export async function publish(
  env: BenchEnv,
  o: { readonly siteId: string; readonly rttMs?: number },
): Promise<{ counts: Counts }> {
  const { store, counts } = side(env, o.rttMs);
  const snapshot = await store.createSnapshot(o.siteId, { actor: PERSON, reason: "publish" });
  const site = await store.getSite(o.siteId);
  if (!site) throw new Error("bench: the site is gone");
  await store.publish(site, snapshot.id);
  return { counts };
}
