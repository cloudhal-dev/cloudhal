/**
 * Snapshots: node refs with content hashes, bodies in the blob store, holds, media roots.
 *
 * A snapshot lands only while the one it was made from is still the site's newest (RFC-0059,
 * amendment A2, #942), so a site's history is one line. The order of the reads carries that: the
 * newest snapshot first, then the site's nodes, so every version read is at least as new as the
 * one the newest snapshot holds. With the reads the other way round, or side by side, an older
 * version could land on top of a newer one. The condition itself is in the batch
 * (`snapshot-insert.ts`); a miss wrote nothing, and `snapshot-retry.ts` says what comes next.
 *
 * A snapshot of the whole working copy (`working`) drops, in its own batch, exactly the marks it
 * read together with the refs (`snapshot-rows.ts`), so:
 * - a mark of the version it holds goes, and a deletion's when the node is not in it;
 * - a mark left with an older hash (an import or an older build wrote the node past it) goes too:
 *   the refs of the same instant hold what came after it;
 * - a write since then has replaced its mark, which has another hash now and stays;
 * - `*` goes by its token, and only when the read began after its hold.
 *
 * Any other snapshot (one with holds, a release, one that landed without the condition) is not the
 * working copy, so it drops nothing: the next one takes care of the marks.
 */
import { assertValid, type NodeRef, type SnapshotV1 } from "@cloudhal/core-contracts";
import type { SqlDriver } from "@cloudhal/storage";
import { assetBlobSha, bucketBlobStatements, newBucketBlobs } from "../bucket-blobs.ts";
import { type AimedStatement, casBatch } from "../cas-settle.ts";
import { BLOB_CONCURRENCY, eachLimited } from "../concurrency.ts";
import { NotFoundError } from "../errors.ts";
import { gcGuard } from "../gc/guard.ts";
import { canonicalJson } from "../hash.ts";
import { composeWithHolds, readHolds } from "../holds.ts";
import { ID_PREFIX } from "../ids.ts";
import { putNodeBody } from "../node-bodies.ts";
import { type ChangeAuthors, nodeHistoryStatements } from "../node-history.ts";
import { dropMarks, stampRecorded, WHOLE_SITE } from "../node-marks.ts";
import { afterNewest, type HeadAt, landed, onHead, timeAfter } from "../snapshot-insert.ts";
import type { SnapshotHeader } from "../snapshot-refs.ts";
import type { BuiltTree, TreeRecord } from "../snapshot-tree.ts";
import { bucketStatements } from "../snapshot-tree-sql.ts";
import {
  type BaseRefs,
  bytesByHash,
  type Head,
  readHead,
  snapshotTree,
} from "../snapshot-tree-write.ts";
import type { StoreContext } from "./context.ts";
import { changeAuthors, ownVersions } from "./snapshot-authors.ts";
import {
  afterMiss,
  Contention,
  newestHeader,
  readOwnVersions,
  releaseRecorder,
  SNAPSHOT_COUNTS,
  takeRecorder,
  type Version,
} from "./snapshot-retry.ts";
import {
  type BodyRow,
  type MarkRow,
  type RefRow,
  readSnapshotRows,
  type SnapshotRows,
} from "./snapshot-rows.ts";
import type { SnapshotDiff, SnapshotInput } from "./types.ts";
import { diffNodeRefs } from "./validation.ts";

/** One call of `create` or `recordSave`, across its tries. */
interface Operation {
  readonly siteId: string;
  readonly input: SnapshotInput;
  /** Before any body is looked for (`gc/guard.ts`); a later try keeps it, which is stricter. */
  readonly startedAt: Date;
  /** What earlier tries have read and stored: a later one reads and writes only what moved. */
  readonly bodies: Map<string, BodyRow>;
  readonly records: Map<string, TreeRecord>;
  readonly put: Set<string>;
  /** The snapshots of the tries that missed, by id. */
  readonly tries: Map<string, SnapshotV1>;
  /** The versions it is there to record, when it may find them in someone else's snapshot. */
  own: readonly Version[];
  readonly contention: Contention;
  /** Its name as the site's recorder, and whether it is that now (`snapshot-retry.ts`). */
  readonly name: string;
  recording: boolean;
}

/** The site as one try reads it: the newest snapshot, then the nodes. */
interface Reading {
  readonly head: HeadAt | undefined;
  readonly parent: BaseRefs | undefined;
  readonly read: SnapshotRows;
  /** Just before the nodes were read. */
  readonly readAt: string;
  readonly siteRev: number;
}

/** A snapshot ready to be written. */
interface Draft {
  readonly head: HeadAt | undefined;
  readonly snapshot: SnapshotV1;
  readonly tree: BuiltTree | undefined;
  readonly diff: SnapshotDiff;
  readonly authors: ChangeAuthors;
  /** Asset hash → its media SHA-256, for the new buckets' media roots. */
  readonly shas: ReadonlyMap<string, string | null>;
  /** Hashes the parent does not hold. */
  readonly fresh: readonly string[];
  /** It copies the whole working copy (no node is held at another version). */
  readonly whole: boolean;
  /** The marks it may drop. */
  readonly marks: readonly MarkRow[];
  readonly bodyOf: (r: RefRow) => string;
  readonly rows: readonly RefRow[];
}

const bodyFrom =
  (siteId: string, bodies: ReadonlyMap<string, string>) =>
  (r: RefRow): string => {
    const body = bodies.get(r.id);
    if (body === undefined) throw new Error(`snapshot of ${siteId}: no body read for ${r.id}`);
    return body;
  };

export class SnapshotEngine {
  readonly #ctx: StoreContext;

  constructor(ctx: StoreContext) {
    this.#ctx = ctx;
  }

  /** A snapshot of its own row, whatever else happens to the site meanwhile. */
  async create(siteId: string, input: SnapshotInput): Promise<SnapshotV1> {
    const made = await this.#record(siteId, input, false);
    if ("nodes" in made) return made;
    throw new Error("a snapshot of its own row was merged"); // `#record` never does
  }

  /**
   * The automatic snapshot after a save: written while `input.actor` has a change no snapshot
   * holds yet, else the snapshot that holds it (RFC-0059 A3).
   */
  async recordSave(siteId: string, input: SnapshotInput): Promise<SnapshotHeader> {
    const made = await this.#record(siteId, input, true);
    if (!("nodes" in made)) return made;
    const { nodes: _, ...header } = made;
    return header;
  }

  async #record(
    siteId: string,
    input: SnapshotInput,
    merge: boolean,
  ): Promise<SnapshotV1 | SnapshotHeader> {
    const op: Operation = {
      siteId,
      input,
      startedAt: new Date(this.#ctx.stamp()),
      bodies: new Map(),
      records: new Map(),
      put: new Set(),
      tries: new Map(),
      own: [],
      contention: new Contention(this.#ctx.waits),
      name: this.#ctx.newId(ID_PREFIX.snapshot),
      recording: false,
    };
    try {
      for (;;) {
        const head = await readHead(this.#ctx.sql, siteId, op.records);
        if (merge && head?.recording && !op.recording && op.contention.idle) {
          op.own = await readOwnVersions(this.#ctx.sql, siteId, input.actor);
          const done = op.own.length > 0 && (await this.#wait(op, true));
          if (done) return done;
          if (op.own.length > 0) continue;
        }
        const reading = await this.#read(op, head);
        const holder = merge ? await this.#merges(op, reading.read.marks) : undefined;
        if (holder) return holder;
        const draft = await this.#draft(op, reading);
        const guarded = !op.contention.spent;
        if (await this.#land(op, draft, guarded)) return await this.#landed(op, draft, guarded);
        op.tries.set(draft.snapshot.id, draft.snapshot);
        op.contention.miss();
        SNAPSHOT_COUNTS.retries++;
        const done = await this.#wait(op, merge);
        if (done) return done;
      }
    } finally {
      // Merged or failed as the recorder: the next one need not wait for the row to lapse.
      if (op.recording) {
        const release = releaseRecorder(siteId, op.name);
        await this.#ctx.sql.run(release.sql, release.params).catch(() => {});
      }
    }
  }

  /**
   * After a miss, or beside a recorder: the snapshot that settles the call after all, or undefined
   * for its turn to try.
   */
  async #wait(op: Operation, merge: boolean): Promise<SnapshotV1 | SnapshotHeader | undefined> {
    const { sql } = this.#ctx;
    const { siteId, contention } = op;
    for (let waited = false; ; waited = true) {
      const after = await afterMiss(sql, siteId, {
        tries: [...op.tries.keys()],
        versions: op.own,
        me: op.name,
      });
      const late = after.landed && op.tries.get(after.landed);
      if (late) return this.#asWritten(late);
      if (after.holder) return this.#merged(after.holder);
      if (contention.late) return undefined;
      // A lost write of the row is no reason to fail the snapshot: it is asked for again.
      if (after.free && (await takeRecorder(sql, siteId, op.name).catch(() => false))) {
        op.recording = true;
        return undefined;
      }
      if (waited && !merge) return undefined;
      await contention.wait();
    }
  }

  /** A save whose changes are all recorded already. Asked on every try: they may go meanwhile. */
  async #merges(op: Operation, marks: readonly MarkRow[]): Promise<SnapshotHeader | undefined> {
    const waiting = ownVersions(marks, op.input.actor);
    if (op.own.length === 0) op.own = waiting;
    return waiting.length === 0 ? this.#holder(op.siteId, op.own) : undefined;
  }

  /** The snapshot another caller recorded `versions` in; none on a site without snapshots. */
  async #holder(siteId: string, versions: readonly Version[]) {
    const { sql } = this.#ctx;
    const { holder } =
      versions.length > 0
        ? await afterMiss(sql, siteId, { tries: [], versions })
        : { holder: await newestHeader(sql, siteId) };
    return holder && this.#merged(holder);
  }

  #merged(holder: SnapshotHeader): SnapshotHeader {
    SNAPSHOT_COUNTS.merged++;
    return holder;
  }

  /** The newest snapshot, and only then the nodes with their marks (see the module comment). */
  async #read(op: Operation, head: Head | undefined): Promise<Reading> {
    const { sql } = this.#ctx;
    const readAt = this.#ctx.stamp();
    const base = head?.refs() ?? Promise.resolve(undefined);
    // Node bodies are content-addressed, and the sweep never takes one a snapshot names, so a hash
    // the previous snapshot holds is already stored (under the site key, or under the global key
    // before 3a-B2, which readers fall back to): only new hashes are read, checked and written, a
    // few at a time. (Every agent edit snapshots; reading or checking every node cost O(site size)
    // per edit, #638.)
    // RFC-0059 §1.3: the parent's refs come from its tree when it has one.
    const [parent, read] = await Promise.all([
      base,
      readSnapshotRows(sql, op.siteId, {
        all: op.input.reason === "publish",
        stored: base.then((b) => new Set((b?.nodes ?? []).map((n) => n.hash))),
        bodies: op.bodies,
      }),
    ]);
    const site = read.rows.find((r) => r.id === op.siteId && r.kind === "site");
    if (!site) throw new NotFoundError("site", op.siteId);
    return { head, parent, read, readAt, siteRev: site.rev };
  }

  /**
   * RFC-0008 §6.2 (S5): an ordinary publish keeps nodes held by a release at their live version (or
   * leaves them out when they are not live). History snapshots capture the whole working copy.
   */
  async #holds(op: Operation): Promise<{ held: ReadonlySet<string>; live: NodeRef[] }> {
    if (op.input.reason !== "publish") return { held: new Set(), live: [] };
    const held = new Set((await readHolds(this.#ctx.sql, op.siteId)).keys());
    if (held.size === 0) return { held, live: [] };
    const site = await this.#ctx.graph.getSite(op.siteId);
    // Only the held nodes' live refs (RFC-0059 §1.5).
    const live = site?.publishedSnapshotId
      ? await this.#ctx.graph.snapshotRefs.refs(site.publishedSnapshotId, { ids: [...held] })
      : undefined;
    return { held, live: live ?? [] };
  }

  async #draft(op: Operation, reading: Reading): Promise<Draft> {
    const { siteId, input } = op;
    const { head, parent, read } = reading;
    const { held, live } = await this.#holds(op);
    const rows = held.size > 0 ? read.rows.filter((r) => !held.has(r.id)) : read.rows;
    const bodyOf = bodyFrom(siteId, read.bodies);
    const stored = new Set((parent?.nodes ?? []).map((n) => n.hash));
    const fresh = new Map<string, string>();
    for (const row of rows) if (!stored.has(row.hash)) fresh.set(row.hash, bodyOf(row));
    // RFC-0059 3a-B2 (#766): under the site key, even when only the global key holds the body.
    const missing = [...fresh].filter(([hash]) => !op.put.has(hash));
    await eachLimited(missing, BLOB_CONCURRENCY, async ([hash, body]) => {
      await putNodeBody(this.#ctx.blobs, siteId, hash, body);
      op.put.add(hash);
    });
    const nodes: NodeRef[] = composeWithHolds(
      rows.map((r) => ({ id: r.id, kind: r.kind, rev: r.rev, hash: r.hash })),
      live,
      new Set(live.map((n) => n.id)),
    );
    const diff = diffNodeRefs(parent?.nodes ?? [], nodes);
    // RFC-0059 1b: the tree, when the parent has one (or there is no parent); a row with a tree
    // stores the header only (`snapshotBody`, #685), one without keeps `nodes` inline.
    const tree =
      !parent || parent.tree
        ? await snapshotTree({
            siteId,
            refs: nodes,
            base: parent?.tree,
            known: bytesByHash(parent?.tree),
            bodies: new Map(
              rows.flatMap((r) => (read.bodies.has(r.id) ? [[r.hash, bodyOf(r)]] : [])),
            ),
            blobs: this.#ctx.blobs,
          })
        : undefined;
    // RFC-0059 §4.2: a working-copy asset's SHA comes with its ref (`RefRow.blob`); a held one's,
    // from its live body (a release holds few nodes).
    const shas = new Map<string, string | null>(
      rows.filter((r) => r.kind === "asset").map((r) => [r.hash, r.blob]),
    );
    for (const r of live.filter((h) => h.kind === "asset"))
      shas.set(
        r.hash,
        assetBlobSha(canonicalJson(await this.#ctx.graph.readSnapshotNode(r, siteId))),
      );
    const snapshot: SnapshotV1 = {
      schemaVersion: 1,
      id: this.#ctx.newId(ID_PREFIX.snapshot),
      siteId,
      ...(head ? { parentId: head.id } : {}),
      siteRev: reading.siteRev,
      reason: input.reason,
      ...(input.label !== undefined ? { label: input.label } : {}),
      actor: input.actor,
      nodes,
      summary: {
        added: diff.added.length,
        changed: diff.changed.length,
        removed: diff.removed.length,
      },
      createdAt: timeAfter(this.#ctx.stamp(), head),
      ...(input.metadata ? { metadata: { ...input.metadata } } : {}),
    };
    assertValid("snapshot", snapshot);
    const whole = held.size === 0;
    return {
      head,
      snapshot,
      tree,
      diff,
      authors: changeAuthors(read.marks, nodes),
      shas,
      fresh: [...fresh.keys()],
      whole,
      marks: whole ? read.marks.filter((m) => m.id !== WHOLE_SITE || m.at <= reading.readAt) : [],
      bodyOf,
      rows,
    };
  }

  /** The one batch; whether the snapshot is there. A miss changed nothing. */
  async #land(op: Operation, draft: Draft, guarded: boolean): Promise<boolean> {
    const { siteId } = op;
    const { snapshot, tree } = draft;
    const here = landed(snapshot.id);
    const row = guarded
      ? onHead(snapshot, tree, draft.head, draft.whole)
      : afterNewest(snapshot, tree, {
          published: 0,
          // Not beside an earlier try that landed late, and not for a site deleted meanwhile.
          where: {
            sql: "EXISTS (SELECT 1 FROM nodes WHERE id = ? AND kind = 'site') AND NOT EXISTS (SELECT 1 FROM snapshots WHERE id IN (SELECT value FROM json_each(?)))",
            params: [siteId, JSON.stringify([...op.tries.keys(), snapshot.id])],
          },
        });
    // RFC-0059 §4.2: the new buckets' `bucket_blobs` rows, the snapshot's media roots, in the same
    // batch, then the records, marked recorded.
    const media = tree ? newBucketBlobs(tree, (ref) => draft.shas.get(ref[3])) : undefined;
    const statements: AimedStatement[] = [
      // #324: a snapshot that exists after a transient error was written; one that does not, was
      // not, or not yet: `afterMiss` asks again.
      {
        ...row,
        aim: {
          probe: { sql: "SELECT 1 AS ok FROM snapshots WHERE id = ?", params: [snapshot.id] },
        },
      },
      ...bucketBlobStatements(siteId, media?.rows ?? [], here),
      ...(tree
        ? bucketStatements(
            siteId,
            { writes: tree.writes, recorded: media?.recorded },
            this.#ctx.stamp(), // the sweep's grace counts from now, not from the snapshot's place
            here,
          )
        : []),
      // #644: one row per node this snapshot adds, changes or removes, under who wrote it.
      ...nodeHistoryStatements(snapshot, draft.diff, {
        guard: here,
        authors: draft.authors,
        rowTime: !guarded,
      }),
      ...gcGuard(siteId, draft.fresh, op.startedAt, here), // 3a-C: fails while a fresh body is collected
      ...(guarded && draft.whole
        ? [
            ...dropMarks(siteId, draft.marks, here),
            ...stampRecorded(
              siteId,
              draft.rows.filter((r) => r.stale),
              here,
            ),
          ]
        : []),
      ...(op.recording ? [releaseRecorder(siteId, op.name, here)] : []),
    ];
    const [first] = await casBatch(this.#ctx.sql, statements);
    const done = first?.changes === 1;
    if (done) op.recording = false;
    return done;
  }

  async #landed(op: Operation, draft: Draft, guarded: boolean): Promise<SnapshotV1> {
    const snapshot = guarded ? draft.snapshot : await this.#asWritten(draft.snapshot);
    if (!guarded) {
      SNAPSHOT_COUNTS.unguarded++;
      console.warn(
        `cloudhal: snapshot ${snapshot.id} of ${op.siteId} lost to others ${op.contention.misses} times and was written without being first; the next one puts the history right`,
      );
    }
    // RFC-0010: a snapshot made to be published gets its bundle now, while the bodies are at hand,
    // so the site Worker's first render after the flip reads a few shards. A bundle is a cache:
    // failing to write it never fails the snapshot (the site Worker writes it on first render).
    if (op.input.reason === "publish") {
      const bodies = new Map(draft.rows.map((r) => [r.hash, draft.bodyOf(r)]));
      await this.#ctx.graph
        .writeSnapshotBundle(snapshot, bodies, draft.tree?.loaded)
        .catch(() => {});
    }
    return snapshot;
  }

  /** `snapshot` with the parent and time its row got (`afterNewest` sets both as it lands). */
  async #asWritten(snapshot: SnapshotV1): Promise<SnapshotV1> {
    const header = await this.#ctx.graph.snapshotRefs.header(snapshot.id);
    return header ? { ...header, nodes: snapshot.nodes } : snapshot;
  }
}

/**
 * Whether `ancestorId` is on `descendantId`'s parent chain (rollback targets an ancestor).
 *
 * The chain is walked in SQL by primary key, `parent_id` only, so no snapshot body is read or
 * parsed (#641; it was one full snapshot per hop, O(depth × site size)). `UNION` keeps each id
 * once, so a cycle ends the walk, and the walk stops at `ancestorId`. A missing snapshot ends the
 * chain: `false`.
 */
export async function isAncestor(
  sql: SqlDriver,
  ancestorId: string,
  descendantId: string,
): Promise<boolean> {
  const hit = await sql.get<{ ok: number }>(
    `WITH RECURSIVE chain(id) AS (
  SELECT parent_id FROM snapshots WHERE id = ?
  UNION
  SELECT s.parent_id FROM snapshots s JOIN chain c ON s.id = c.id WHERE c.id <> ?
)
SELECT 1 AS ok FROM chain WHERE id = ? LIMIT 1`,
    [descendantId, ancestorId, ancestorId],
  );
  return hit !== undefined;
}
