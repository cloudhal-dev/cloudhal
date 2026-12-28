/**
 * `repair_blocks`: the drafts' migratable broken blocks in one page of nodes, repaired through the
 * store's writers, then one snapshot (see `./index.ts`).
 */
import type { Actor, Page, Site, SnapshotV1 } from "@cloudhal/core-contracts";
import type { BlockWriter } from "../body-index.ts";
import type { SiteGraphStore } from "../store.ts";
import type { CatalogMigrations } from "../surfaces/catalog/removed.ts";
import { type BrokenBlock, type BrokenNodeKind, type Judge, nodeBrokenBlocks } from "./judge.ts";
import { judgeFor, pageWindow, requireSite } from "./list.ts";
import { repairSection } from "./repair.ts";
import { encodeCursor, type ReadNode, readNodes } from "./source.ts";

/** The snapshot's `metadata["cloudhal.migration"]` after a repair. */
export const REPAIR_BLOCKS_MIGRATION = "0051-repair-blocks";

/**
 * Nodes one call writes at most, whatever its `limit`. Workers Free gives an invocation 1,000 calls
 * to D1 and R2 together (2026-12-28; a batch is one). A plain page costs 8, its body in the closing
 * snapshot included, and a live one with a file, a translation group and a reference condition 11
 * (`test/broken-blocks-calls.test.ts` counts them): 50 of those are 560. The rest is for the
 * request's own reads, live rooms and pages with more such lists (18 calls a page still fit). It is
 * also `BROKEN_BLOCKS_MAX_IDS`: named nodes have no cursor, so they must fit one call.
 */
export const REPAIR_BLOCKS_MAX_WRITES = 50;

export interface RepairBlocksOptions {
  readonly actor: Actor;
  /** The body-block provenance of the writes (`mcp` for agents, `api` for people and the CLI). */
  readonly via?: BlockWriter["via"] | undefined;
  /** Only these nodes; else a page of nodes as `list_broken_blocks` reads them. */
  readonly nodeIds?: readonly string[] | undefined;
  /** Nodes to read; the call stops earlier at `REPAIR_BLOCKS_MAX_WRITES` nodes to write. */
  readonly limit?: number | undefined;
  readonly cursor?: string | undefined;
  /** Say what would be repaired; write nothing. */
  readonly dryRun?: boolean | undefined;
  /** The snapshot after the writes (default: `manual`, "repair_blocks"). */
  readonly snapshot?: { readonly reason: SnapshotV1["reason"]; readonly label: string } | undefined;
  readonly tables?: CatalogMigrations | undefined;
}

/** One node a repair changed (a dry run: would change). */
export interface RepairedNode {
  readonly nodeId: string;
  readonly nodeKind: BrokenNodeKind;
  readonly title: string;
  /** The broken blocks it fixes (`BrokenBlock.componentId`). */
  readonly fixed: readonly string[];
  /** What changed, as `<id>: …` lines (props deleted, settings filled, migrations). */
  readonly notes: readonly string[];
}

export interface RepairBlocksResult {
  readonly siteId: string;
  readonly dryRun: boolean;
  readonly repaired: readonly RepairedNode[];
  /** Broken blocks in the nodes read that this call leaves as they are. */
  readonly left: readonly BrokenBlock[];
  /** Nodes whose write was refused (changed meanwhile, held by a release, a write check). */
  readonly skipped: readonly { readonly nodeId: string; readonly reason: string }[];
  /** Nodes written. */
  readonly written: number;
  /** Nodes this call finished with: fewer than `limit` when it stopped at its write limit. */
  readonly scanned: number;
  readonly nodes: number;
  /** While nodes remain: the first one this call did not finish with. */
  readonly nextCursor?: string;
  /** The snapshot taken after the writes. */
  readonly snapshotId?: string;
}

/** A node's repair: the node to write, what it fixes, and its rows still broken after it. */
interface NodeRepair {
  readonly kind: "page" | "site";
  readonly next: Page | Site;
  readonly node: RepairedNode;
}

function repairPage(page: Page, judge: Judge): NodeRepair | undefined {
  const fixed: string[] = [];
  const notes: string[] = [];
  const sections = page.sections.map((s) => {
    if (s.kind !== "surface" && s.kind !== "component") return s;
    const r = repairSection(s, `sections/${s.id}`, judge);
    if (!r) return s;
    fixed.push(...r.fixed);
    notes.push(...r.notes);
    return r.section;
  });
  if (fixed.length === 0) return undefined;
  const node = { nodeId: page.id, nodeKind: "page" as const, title: page.title, fixed, notes };
  return { kind: "page", next: { ...page, sections }, node };
}

function repairSite(site: Site, judge: Judge): NodeRepair | undefined {
  const footer = site.chrome?.footer;
  const region = footer?.region;
  if (!footer || !region || (region.kind !== "surface" && region.kind !== "component"))
    return undefined;
  const r = repairSection(region, "footer", judge);
  if (!r) return undefined;
  const next: Site = {
    ...site,
    chrome: { ...site.chrome, footer: { ...footer, region: r.section } },
  };
  const node = {
    nodeId: site.id,
    nodeKind: "site" as const,
    title: site.name,
    fixed: [...r.fixed],
    notes: [...r.notes],
  };
  return { kind: "site", next, node };
}

const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What one call did so far. */
interface Tally {
  readonly repaired: RepairedNode[];
  readonly left: BrokenBlock[];
  readonly skipped: { nodeId: string; reason: string }[];
  written: number;
}

/**
 * One node's broken blocks: repaired and written when a repair fixes any, else left. False, with
 * nothing done, when the node needs a write and the call has none left (a refused write counts).
 */
async function repairNode(
  n: ReadNode,
  c: {
    store: SiteGraphStore;
    judge: Judge;
    site: Site;
    writer: { writer: { actor: Actor; via: BlockWriter["via"] } };
    dryRun: boolean;
    out: Tally;
  },
): Promise<boolean> {
  const { out } = c;
  const rows = nodeBrokenBlocks(n, c.judge, c.site);
  if (rows.length === 0) return true;
  const fix =
    n.kind === "page"
      ? repairPage(n.body as Page, c.judge)
      : n.kind === "site"
        ? repairSite(n.body as Site, c.judge)
        : undefined;
  if (!fix) {
    out.left.push(...rows);
    return true;
  }
  if (!c.dryRun) {
    if (out.written + out.skipped.length >= REPAIR_BLOCKS_MAX_WRITES) return false;
    try {
      if (fix.kind === "page") await c.store.updatePage(fix.next as Page, c.writer);
      else await c.store.updateSite(fix.next as Site);
      out.written++;
    } catch (e) {
      out.skipped.push({ nodeId: n.id, reason: reasonOf(e) });
      out.left.push(...rows);
      return true;
    }
  }
  const fixed = new Set(fix.node.fixed);
  out.repaired.push(fix.node);
  out.left.push(...rows.filter((r) => !fixed.has(r.componentId)));
  return true;
}

/** Repairs the drafts' migratable broken blocks in one page of nodes (see `./index.ts`). */
export async function repairBrokenBlocks(
  store: SiteGraphStore,
  siteId: string,
  options: RepairBlocksOptions,
): Promise<RepairBlocksResult> {
  const site = await requireSite(store, siteId);
  const at = pageWindow(options);
  const read = await readNodes(store, siteId, "draft", at);
  const judge = await judgeFor(store, site, options.tables);
  const writer = { writer: { actor: options.actor, via: options.via ?? "api" } };
  const out: Tally = { repaired: [], left: [], skipped: [], written: 0 };
  const call = { store, judge, site, writer, dryRun: options.dryRun === true, out };
  let scanned = 0;
  for (const n of read.nodes) {
    if (!(await repairNode(n, call))) break;
    scanned++;
  }
  const { repaired, left, skipped, written } = out;
  const snapshot =
    written > 0
      ? await store.createSnapshot(siteId, {
          actor: options.actor,
          reason: options.snapshot?.reason ?? "manual",
          label: options.snapshot?.label ?? "repair_blocks",
          metadata: { "cloudhal.migration": REPAIR_BLOCKS_MIGRATION },
        })
      : undefined;
  const next = at.offset + scanned;
  return {
    siteId,
    dryRun: options.dryRun === true,
    repaired,
    left,
    skipped,
    written,
    scanned,
    nodes: read.total,
    ...(!at.ids && next < read.total ? { nextCursor: encodeCursor(next) } : {}),
    ...(snapshot ? { snapshotId: snapshot.id } : {}),
  };
}
