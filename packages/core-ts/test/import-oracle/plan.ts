/**
 * An import as it was before RFC-0063 phase 3 (0.19), for `sync-import.test.ts`: it wrote every
 * snapshot's refs out and checked them all. The new one must write the same rows, answer the same
 * and refuse what this refuses. The files of this folder are `sync-plan.ts`, `sync-checks.ts`,
 * `sync-bundle-v1.ts`, `sync-import-trees.ts` and `sync-history.ts` of then, less what has not
 * changed since. Do not change them.
 */
import type { Actor, NodeRef, Site } from "@cloudhal/core-contracts";
import { SQL_LIMITS, type SqlStatement } from "@cloudhal/storage";
import { mediaBlobKey } from "../../src/assets.ts";
import { InvariantError } from "../../src/errors.ts";
import { gcImportFront } from "../../src/gc/import-hold.ts";
import { canonicalJson, sha256Hex } from "../../src/hash.ts";
import { checkHosts, hostStatements, hostsOf, type SiteHost } from "../../src/hosts.ts";
import { rebuildListValues } from "../../src/list-values/backfill.ts";
import { importListStatements } from "../../src/list-values/site-plan.ts";
import { refsRebuild } from "../../src/media/refs-rebuild.ts";
import { headNodeBody, nodeBodyKey, readNodeBody } from "../../src/node-bodies.ts";
import {
  type FieldTypeSupport,
  REFERENCE_LISTINGS_VERSION,
  referenceTypesSupported,
} from "../../src/references/definitions.ts";
import { entryRefsRebuild } from "../../src/references/rebuild.ts";
import {
  type CopySiteOptions,
  type CopySiteResult,
  type NodeRow,
  type SiteBundle,
  type SiteBundleV1,
  type StoragePair,
  SyncConflictError,
} from "../../src/sync-bundle.ts";
import { assertSnapshotCatalog } from "../../src/sync-catalog.ts";
import {
  assertIdsFree,
  assertNodeBody,
  assertSnapshotFieldTypes,
  assertTimeZone,
  listedMedia,
} from "../../src/sync-checks.ts";
import { planLedger } from "../../src/sync-ledger.ts";
import {
  assertNodeCount,
  changedNodes,
  guardStatements,
  NODE_COLUMNS,
  nodeGuard,
  replaceNodes,
  runNodeBatch,
  SiteChangedError,
} from "../../src/sync-nodes.ts";
import type {
  ImportPlan,
  ImportPlanOptions,
  ImportWrites,
  VerifiedBody,
} from "../../src/sync-plan.ts";
import { importedPointer, keepTargetSettings } from "../../src/sync-published.ts";
import { bundleAsV1 } from "./bundle-v1.ts";
import { checkBundle, snapshotRefs } from "./checks.ts";
import { importHistoryStatements } from "./history.ts";
import { foldedPointer, importSnapshotStatements } from "./import-trees.ts";

/** Each bundle snapshot's node refs, parsed once. */
type SnapshotRefs = { id: string; refs: NodeRef[] }[];

const HASH = /^[0-9a-f]{64}$/;

/** The content the target's ledger has taken down. */
async function takenDown(to: StoragePair, siteId: string): Promise<ReadonlySet<string>> {
  const down = await to.sql.all<{ sha256: string }>(
    "SELECT sha256 FROM media_blobs WHERE site_id = ? AND state = 'purged'",
    [siteId],
  );
  return new Set(down.map((r) => r.sha256));
}

/** The listed media against the target's blob store and ledger; missing ones throw unless `report`. */
async function mediaOnTarget(
  to: StoragePair,
  bundle: SiteBundleV1,
  options: { report: boolean; down: ReadonlySet<string> },
): Promise<ImportPlan["media"]> {
  const { listed, purged } = listedMedia(bundle);
  const wanted = listed.filter((m) => !purged.has(m.sha256));
  const media: ImportPlan["media"] = { present: [], missing: [], wrongSize: [], takenDownHere: [] };
  for (const m of wanted) {
    const head = await to.blobs.head(mediaBlobKey(bundle.siteId, m.sha256));
    if (!head) media.missing.push(m);
    else if (head.size === m.bytes) media.present.push(m);
    else media.wrongSize.push(m);
  }
  media.takenDownHere = wanted.filter((m) => options.down.has(m.sha256));
  if (media.missing.length > 0 && !options.report)
    throw new InvariantError(
      "missing_media",
      `the target is missing ${media.missing.length} media file(s); copy them first`,
      { missing: media.missing.map((m) => m.sha256) },
    );
  return media;
}

/**
 * The node bodies the target's site key lacks, each verified against its content hash and
 * validated as the node of every snapshot ref to it (`assertNodeBody`, invariant 2). A body the
 * site key holds is the target's own and is neither read from the bundle nor written; one held
 * only under the old global key is written again under the site key (RFC-0059 3a-B2, #766).
 */
async function bodiesToWrite(
  to: StoragePair,
  bundle: SiteBundleV1,
  snapshots: SnapshotRefs,
): Promise<{ blobs: VerifiedBody[]; held: string[] }> {
  // The distinct refs to each body (most bodies appear in many snapshots).
  const refs = new Map<string, Map<string, NodeRef>>();
  for (const s of snapshots)
    for (const r of s.refs) {
      const forBody = refs.get(r.hash) ?? new Map<string, NodeRef>();
      forBody.set(`${r.kind}\u0000${r.id}\u0000${r.rev}`, r);
      refs.set(r.hash, forBody);
    }
  const out: VerifiedBody[] = [];
  const held: string[] = [];
  for (const [hash, text] of Object.entries(bundle.blobs).sort(([a], [b]) => a.localeCompare(b))) {
    if (!HASH.test(hash)) throw new Error(`invalid blob hash ${hash}`);
    // RFC-0059 3a-B2: held means under the site key; a global-only body is verified and written.
    if (await to.blobs.head(nodeBodyKey(bundle.siteId, hash))) {
      held.push(hash);
      continue;
    }
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      // Never the parser's message: it can quote the body.
      throw new Error(`blob ${hash} is not JSON`);
    }
    if ((await sha256Hex(canonicalJson(body))) !== hash)
      throw new Error(`blob ${hash} does not match its content`);
    assertNodeBody(bundle.siteId, hash, body, [...(refs.get(hash)?.values() ?? [])]);
    out.push({ hash, text, body });
  }
  // #876: the bodies `copySite` left out because the target holds them, for the same re-check.
  for (const hash of refs.keys())
    if (
      !Object.hasOwn(bundle.blobs, hash) &&
      (await to.blobs.head(nodeBodyKey(bundle.siteId, hash)))
    )
      held.push(hash);
  return { blobs: out, held };
}

/**
 * The site bodies the bundle's *new* snapshots name that the target already holds. Node bodies
 * are content-addressed and shared by every site, so a site body held for a site whose renderer
 * reads the RFC-0045 types could be re-pointed by another site's new snapshot: the gate checks
 * them too. Snapshots the target has were accepted already, and a capable site needs no read.
 * Unreadable ones are left to `assertSnapshotsBacked`.
 */
async function heldSiteBodies(
  to: StoragePair,
  siteHashes: ReadonlySet<string>,
  gate: { written: readonly VerifiedBody[]; support: FieldTypeSupport | undefined; siteId: string },
): Promise<{ hash: string; body: unknown }[]> {
  const { written, support, siteId } = gate;
  // A site whose renderer reads the highest version needs neither gate (versions only add).
  if (
    siteHashes.size === 0 ||
    (await referenceTypesSupported(siteId, support, REFERENCE_LISTINGS_VERSION))
  )
    return [];
  const mine = new Set(written.map((b) => b.hash));
  const out: { hash: string; body: unknown }[] = [];
  for (const hash of siteHashes) {
    if (mine.has(hash) || !HASH.test(hash)) continue;
    const blob = await readNodeBody(to.blobs, siteId, hash);
    if (!blob) continue;
    try {
      out.push({ hash, body: JSON.parse(new TextDecoder().decode(blob)) });
    } catch {
      // Not JSON: not a site body this gate can read; the snapshot's own checks stand.
    }
  }
  return out;
}

/** Every snapshot must be fully backed by blobs: the bundle's or the target's. */
async function assertSnapshotsBacked(
  to: StoragePair,
  bundle: SiteBundleV1,
  snapshots: SnapshotRefs,
): Promise<void> {
  // Each body once: most are in many snapshots, and a pull in pages leaves all of them out.
  const backed = new Set<string>();
  for (const snap of snapshots)
    for (const n of snap.refs) {
      if (backed.has(n.hash)) continue;
      if (
        !Object.hasOwn(bundle.blobs, n.hash) &&
        !(await headNodeBody(to.blobs, bundle.siteId, n.hash))
      )
        throw new Error(`snapshot ${snap.id} references a missing blob ${n.hash}`);
      backed.add(n.hash);
    }
}

/** Snapshots are immutable: only the missing ones are inserted. */
async function snapshotsToAdd(to: StoragePair, bundle: SiteBundleV1): Promise<{ ids: string[] }> {
  const existing = new Set(
    (
      await to.sql.all<{ id: string }>("SELECT id FROM snapshots WHERE site_id = ?", [
        bundle.siteId,
      ])
    ).map((r) => r.id),
  );
  return { ids: bundle.snapshots.filter((s) => !existing.has(s.id)).map((s) => s.id) };
}

/** The project row is inserted when missing, never overwritten. */
async function projectToAdd(
  to: StoragePair,
  bundle: SiteBundleV1,
): Promise<SqlStatement | undefined> {
  const p = bundle.project;
  if (!p || (await to.sql.get("SELECT id FROM projects WHERE id = ?", [p.id]))) return undefined;
  return {
    sql: "INSERT INTO projects (id, rev, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    params: [p.id, p.rev, p.body, p.created_at, p.updated_at],
  };
}

interface NodeChanges extends Pick<ImportPlan, "unchanged" | "nodes" | "conflict"> {
  /** The rows to write (the bundle's, with the target's publish pointer for `published: "target"`). */
  rows: NodeRow[];
  target: NodeRow[];
}

/** The bundle's nodes against the target's, by (id, rev, hash); a bootstrap conflict throws unless `report`. */
async function nodeChanges(
  to: StoragePair,
  bundle: SiteBundleV1,
  mode: ImportPlan["mode"],
  options: ImportPlanOptions,
): Promise<NodeChanges> {
  const { siteId } = bundle;
  const target = await to.sql.all<NodeRow>(
    `SELECT ${NODE_COLUMNS} FROM nodes WHERE site_id = ? ORDER BY id`,
    [siteId],
  );
  // The nodes the caller read before it planned (`base`): what changed since is not overwritten.
  const moved = options.base ? changedNodes(options.base, target) : [];
  if (moved.length > 0) throw new SiteChangedError(siteId, moved);
  // A push keeps the deployment's publish pointer once it has one (`published: "target"`).
  // `history` is a person's setting (RFC-0059 §4.4): only a pull takes the bundle's.
  const rows = await keepTargetSettings(bundle.nodes, target, siteId, {
    published: options.published === "target",
    history: options.history !== "source",
  });
  const sig = (n: NodeRow) => `${n.id}@${n.rev}:${n.hash}`;
  const srcSig = new Set(rows.map(sig));
  const dstSig = new Set(target.map(sig));
  const unchanged = srcSig.size === dstSig.size && [...srcSig].every((x) => dstSig.has(x));
  const byId = new Map(target.map((n) => [n.id, n]));
  const ids = new Set(rows.map((n) => n.id));
  const nodes: ImportPlan["nodes"] = {
    added: rows.filter((n) => !byId.has(n.id)),
    changed: rows.flatMap((n) => {
      const from = byId.get(n.id);
      return from && sig(from) !== sig(n) ? [{ from, to: n }] : [];
    }),
    removed: target.filter((n) => !ids.has(n.id)),
  };
  if (unchanged || target.length === 0 || mode === "replace")
    return { unchanged, nodes, rows, target };
  const conflict = [
    ...new Set([
      ...rows.filter((n) => !dstSig.has(sig(n))).map((n) => n.id),
      ...target.filter((n) => !srcSig.has(sig(n))).map((n) => n.id),
    ]),
  ];
  if (!options.report) throw new SyncConflictError(siteId, conflict);
  return { unchanged, nodes, conflict, rows, target };
}

/** What the written site node points production at; undefined when no node is written. */
function publishedOf(changes: NodeChanges, siteId: string): string | undefined {
  if (changes.unchanged || changes.conflict) return undefined;
  const row = changes.rows.find((n) => n.kind === "site" && n.id === siteId);
  return row && (JSON.parse(row.body) as Site).publishedSnapshotId;
}

/**
 * The atomic batch (AGENTS.md rule 4). One that writes the node set starts with the guard over the
 * nodes the plan read (`sync-nodes.ts`); one that does not has nothing to overwrite (#196).
 */
function nodeBatch(
  bundle: SiteBundleV1,
  siteRow: NodeRow,
  changes: NodeChanges,
  extra: {
    project: SqlStatement | undefined;
    hosts: readonly SiteHost[];
    lists: readonly SqlStatement[];
    at: string;
    actor: Actor | undefined;
    /** The import adds or restores snapshots. */
    history: boolean;
  },
): Pick<ImportWrites, "batch" | "guard" | "inserted" | "deleted"> {
  const { siteId } = bundle;
  const project = extra.project ? [extra.project] : [];
  const written = changes.rows.find((n) => n.kind === "site" && n.id === siteId) ?? siteRow;
  const hosts = hostStatements(extra.hosts, { siteId, hash: written.hash });
  // RFC-0063 §2: a fresh hold token with the last of what the import writes, so an export in pages
  // that read anything older starts again. The first snapshot batch's token is there too early.
  const hold = () => gcImportFront(siteId, []);
  if (changes.unchanged || changes.conflict)
    return {
      batch: [...project, ...hosts, ...(extra.history ? hold() : [])],
      inserted: 0,
      deleted: 0,
    };
  const guard = nodeGuard(siteId, changes.target);
  const batch: SqlStatement[] = [
    ...guardStatements(guard, extra.at),
    ...hold(),
    ...project,
    ...replaceNodes(
      siteId,
      changes.rows,
      { actor: extra.actor, at: extra.at },
      changes.target.length === 0,
    ),
    ...extra.lists,
    ...importedPointer(siteId, changes.rows),
    // The derived reference index follows the node set in the same batch (RFC-0004 §4.4), and
    // only then: beside an unchanged node set its plan-time rows could replace a concurrent
    // write's fresher ones (#196). Its chunked `INSERT`s count against the cap below.
    ...refsRebuild(siteId, changes.rows),
    // RFC-0045 §2.4: `entry_refs` likewise, under exactly the same condition (R10).
    ...entryRefsRebuild(siteId, changes.rows),
    ...hosts,
  ];
  // Within the node limit this takes about 1 GB of nodes, or some 800,000 references.
  if (batch.length > SQL_LIMITS.maxBatchStatements)
    throw new Error(
      `site ${siteId} is too large for one atomic import: its ${bundle.nodes.length} nodes and their references take ${batch.length} statements, and one batch takes at most ${SQL_LIMITS.maxBatchStatements}`,
    );
  return { batch, guard, inserted: changes.rows.length, deleted: changes.target.length };
}

/** The bundle's takedowns against the target's blob store and ledger. */
async function takedownsOnTarget(
  to: StoragePair,
  bundle: SiteBundleV1,
  down: ReadonlySet<string>,
): Promise<ImportPlan["takedowns"]> {
  const purged = bundle.purged ?? [];
  const bytesHere: string[] = [];
  for (const p of purged)
    if (await to.blobs.head(mediaBlobKey(bundle.siteId, p.sha256))) bytesHere.push(p.sha256);
  const recorded = purged.filter((p) => !down.has(p.sha256)).map((p) => p.sha256);
  return { listed: purged.length, bytesHere, recorded };
}

/** Every check and target read of an import, in `importSite`'s order; nothing is written. */
export async function prepareImport(
  to: StoragePair,
  input: SiteBundle,
  options: ImportPlanOptions,
): Promise<{ plan: ImportPlan; writes: ImportWrites }> {
  const mode = options.mode ?? "bootstrap";
  assertNodeCount(input.siteId, input.nodes);
  // RFC-0059 §5.3: an `@2` bundle is read as the `@1` it names, so every check sees one shape.
  const bundle = await bundleAsV1(input);
  const { siteId } = bundle;
  const { siteRow, unknownBlocks } = await checkBundle(bundle, options);
  await assertTimeZone(to, siteId, bundle);
  const down = await takenDown(to, siteId);
  const media = await mediaOnTarget(to, bundle, { report: options.report === true, down });
  // RFC-0034 §4: the site's hostnames must be free in the target installation.
  const hosts = hostsOf(JSON.parse(siteRow.body) as Site);
  await checkHosts(to.sql, hosts);
  await assertIdsFree(to, bundle);
  const refs = bundle.snapshots.map((s) => ({ id: s.id, refs: snapshotRefs(s) }));
  const { blobs, held: heldBodies } = await bodiesToWrite(to, bundle, refs);
  // RFC-0045 §1: the site bodies of snapshots too, once verified, and the held ones they name.
  const siteHashes = new Set(
    refs.flatMap((s) => s.refs.filter((r) => r.kind === "site").map((r) => r.hash)),
  );
  const snapshots = await snapshotsToAdd(to, bundle);
  const added = new Set(snapshots.ids);
  const newSiteHashes = new Set(
    refs
      .filter((s) => added.has(s.id))
      .flatMap((s) => s.refs.filter((r) => r.kind === "site").map((r) => r.hash)),
  );
  const held = await heldSiteBodies(to, newSiteHashes, {
    written: blobs,
    support: options.fieldTypes,
    siteId,
  });
  await assertSnapshotFieldTypes(siteId, [...blobs, ...held], siteHashes, options.fieldTypes);
  // RFC-0051 §3: the page, entry and site bodies written, against the target's catalog.
  const kinds = new Map(refs.flatMap((s) => s.refs.map((r) => [r.hash, r.kind] as const)));
  const snapshotUnknown = await assertSnapshotCatalog(siteId, blobs, kinds, options.catalog);
  const unknown = [...new Set([...unknownBlocks, ...snapshotUnknown])].sort();
  await assertSnapshotsBacked(to, bundle, refs);
  const project = await projectToAdd(to, bundle);
  const changes = await nodeChanges(to, bundle, mode, options);
  const folded = await foldedPointer(to, bundle, publishedOf(changes, siteId));
  const snapshotWrites = await importSnapshotStatements(to, bundle, added, folded);
  // RFC-0042 §4: the list values start over with the node set (rebuilt after the batch).
  const at = new Date().toISOString();
  const lists = await importListStatements(siteId, changes.rows, at);
  const nodes = nodeBatch(bundle, siteRow, changes, {
    project,
    hosts,
    lists,
    at,
    actor: options.actor,
    history: snapshotWrites.length > 0,
  });
  const ledger = planLedger(bundle);
  const takedowns = (bundle.purged ?? []).map((p) => mediaBlobKey(siteId, p.sha256));
  const plan: ImportPlan = {
    siteId,
    mode,
    fresh: changes.target.length === 0,
    unchanged: changes.unchanged,
    nodes: changes.nodes,
    ...(changes.conflict ? { conflict: changes.conflict } : {}),
    blobs: blobs.length,
    snapshots: snapshots.ids,
    projectAdded: project !== undefined,
    media,
    takedowns: await takedownsOnTarget(to, bundle, down),
    ...(unknown.length ? { unknownBlocks: unknown } : {}),
  };
  return {
    plan,
    writes: {
      blobs,
      held: heldBodies,
      snapshots: snapshotWrites,
      history: await importHistoryStatements(to, bundle, snapshots.ids),
      ...nodes,
      ledger,
      takedowns,
    },
  };
}

/** `importSite` with this plan: the same writes in the same order. */
export async function importSiteBefore(
  to: StoragePair,
  bundle: SiteBundle,
  options: CopySiteOptions = {},
): Promise<CopySiteResult> {
  const { plan, writes } = await prepareImport(to, bundle, { ...options, report: false });
  for (const b of writes.blobs)
    await to.blobs.put(nodeBodyKey(plan.siteId, b.hash), new TextEncoder().encode(b.text));
  for (const s of [writes.snapshots, writes.history]) if (s.length > 0) await to.sql.batch(s);
  if (writes.batch.length > 0) await runNodeBatch(to.sql, writes.batch, writes.guard);
  if (writes.ledger.length > 0) await to.sql.batch(writes.ledger);
  for (const key of writes.takedowns) await to.blobs.delete(key);
  if (!plan.unchanged)
    await rebuildListValues(to.sql, { siteId: plan.siteId, budget: { entries: 5000, ms: 15_000 } });
  return {
    nodes: { inserted: writes.inserted, deleted: writes.deleted, unchanged: plan.unchanged },
    snapshots: plan.snapshots.length,
    blobs: writes.blobs.length,
    ...(plan.unknownBlocks ? { unknownBlocks: plan.unknownBlocks } : {}),
  };
}
