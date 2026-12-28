/**
 * RFC-0051 §2 / ADR-0052: `cloudhal blocks rename <from> <to>` — a theme block's name moved in
 * stored content, explicitly. It replaces RFC-0018 §1's rename map, which would have been an
 * implicit write on deploy.
 *
 * - **What it reads**: the site, then every page and entry of the site whose stored JSON holds
 *   `from` (an `instr` prefilter), in creation order; `nodes.ts` lists the places a name lives.
 * - **What it writes**: drafts only, through the store's own writers (`updateSite`, `updatePage`,
 *   `updateContentEntry`): each node is one CAS on the revision read, in the store's atomic
 *   batch (no interactive transaction), with every write check the store runs. A node changed
 *   meanwhile, held by a release or refused by a check is skipped and reported; nothing publishes.
 * - **Budget**: one call writes at most `BLOCK_RENAME_BUDGET` nodes and answers `done: false`;
 *   calling again resumes, since renamed nodes no longer hold `from`. The call that finishes takes
 *   the one snapshot (`continued` says an earlier call already wrote).
 * - **Refusals** (422 `block_rename_refused`): from or to a built-in, a primitive or a `ch-` name
 *   (`from` may be `ch-*`: that is the rename it exists for), or to a name the store's registry
 *   does not declare as a theme block.
 */
import type { Actor, ContentEntry, Page, Site } from "@cloudhal/core-contracts";
import { blockRenameRefusal, isBuiltInBlock } from "../block-names.ts";
import { InvariantError, NotFoundError } from "../errors.ts";
import { listNodes } from "../node-pages.ts";
import type { NodeKind } from "../nodes.ts";
import type { SiteGraphStore } from "../store.ts";
import {
  addCounts,
  type BlockRenameCounts,
  type NodeRename,
  noCounts,
  renameEntryBlocks,
  renamePageBlocks,
  renameSiteBlocks,
} from "./nodes.ts";

export { renameBlockInMarkdown } from "./markdown.ts";
export type { BlockRenameCounts } from "./nodes.ts";

/**
 * What one call writes before it answers `done: false`. Workers Free gives an invocation 1,000
 * calls to D1 and R2 together (2026-12-28), and a page costs about nine: its writer's batch and
 * reads, and its body in the closing snapshot. 80 pages make about 730, so writes that need more
 * reads still fit; the 200 before #907 made about 1,800. The caller loops, so on Paid the smaller
 * number only means more, shorter requests.
 */
export const BLOCK_RENAME_BUDGET = { nodes: 80, ms: 20_000 } as const;

/** The snapshot's `metadata["cloudhal.migration"]`. */
export const BLOCK_RENAME_MIGRATION = "0051-block-rename";

export interface BlockRenameOptions {
  readonly from: string;
  readonly to: string;
  readonly actor: Actor;
  /** Count what would change; write nothing. */
  readonly dryRun?: boolean | undefined;
  /** An earlier call of this rename wrote and answered `done: false`: snapshot at the end. */
  readonly continued?: boolean | undefined;
  readonly budget?: { readonly nodes?: number; readonly ms?: number } | undefined;
}

export interface BlockRenameResult {
  readonly from: string;
  readonly to: string;
  readonly dryRun: boolean;
  /** False when the budget ran out: call again with `continued: true`. */
  readonly done: boolean;
  /** What this call changed (a dry run: what the whole rename would change). */
  readonly counts: BlockRenameCounts;
  /** Nodes this call changed (a dry run: would change), by kind. */
  readonly nodes: { pages: number; entries: number; site: number };
  /** Nodes this call wrote. */
  readonly written: number;
  /** Nodes left as they are, and why. */
  readonly skipped: readonly { readonly nodeId: string; readonly reason: string }[];
  /** Uses of `from` the rename could not reach (a directive inside a list item or a quote). */
  readonly leftovers: readonly { readonly nodeId: string; readonly count: number }[];
  /** The snapshot taken after the last write. */
  readonly snapshotId?: string | undefined;
}

type Planned =
  | { kind: "site"; id: string; rename: NodeRename<Site> }
  | { kind: "page"; id: string; rename: NodeRename<Page> }
  | { kind: "entry"; id: string; rename: NodeRename<ContentEntry> };

/** Nodes of `kind` in the site whose stored JSON holds `name`, oldest first. */
function candidates<T>(store: SiteGraphStore, siteId: string, kind: NodeKind, name: string) {
  const where = { sql: "instr(body, ?) > 0", params: [name] };
  return listNodes<T>(store.sql, { siteId, kind, where });
}

async function plan(store: SiteGraphStore, siteId: string, from: string, to: string) {
  const site = await store.getSite(siteId);
  if (!site) throw new NotFoundError("site", siteId);
  const out: Planned[] = [];
  const s = renameSiteBlocks(site, from, to);
  if (s) out.push({ kind: "site", id: site.id, rename: s });
  for (const page of await candidates<Page>(store, siteId, "page", from)) {
    const r = renamePageBlocks(page, from, to);
    if (r) out.push({ kind: "page", id: page.id, rename: r });
  }
  for (const entry of await candidates<ContentEntry>(store, siteId, "contentEntry", from)) {
    const r = renameEntryBlocks(entry, from, to);
    if (r) out.push({ kind: "entry", id: entry.id, rename: r });
  }
  return out;
}

/** Writes one planned node with the store's writer (CAS on the revision it was read at). */
async function write(store: SiteGraphStore, p: Planned, actor: Actor): Promise<void> {
  const writer = { writer: { actor, via: "api" as const } };
  if (p.kind === "site") await store.updateSite(p.rename.next);
  else if (p.kind === "page") await store.updatePage(p.rename.next, writer);
  else await store.updateContentEntry(p.rename.next, writer);
}

const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Renames a theme block type in the site's stored drafts (see the module comment). */
export async function renameBlockType(
  store: SiteGraphStore,
  siteId: string,
  options: BlockRenameOptions,
): Promise<BlockRenameResult> {
  const { from, to } = options;
  const declared = (name: string) => !isBuiltInBlock(name) && store.blocks.get(name) !== undefined;
  const refusal = blockRenameRefusal(from, to, declared);
  if (refusal) throw new InvariantError("block_rename_refused", refusal, { from, to });
  const planned = await plan(store, siteId, from, to);
  const leftovers = planned
    .filter((p) => p.rename.leftovers > 0)
    .map((p) => ({ nodeId: p.id, count: p.rename.leftovers }));
  const changing = planned.filter((p) => Object.values(p.rename.counts).some((n) => n > 0));
  const counts = noCounts();
  const nodes = { pages: 0, entries: 0, site: 0 };
  const tally = (p: Planned) => {
    addCounts(counts, p.rename.counts);
    nodes[p.kind === "entry" ? "entries" : p.kind === "page" ? "pages" : "site"]++;
  };
  const base = { from, to, counts, nodes, leftovers };
  if (options.dryRun) {
    for (const p of changing) tally(p);
    return { ...base, dryRun: true, done: true, written: 0, skipped: [] };
  }
  const budget = {
    nodes: options.budget?.nodes ?? BLOCK_RENAME_BUDGET.nodes,
    ms: options.budget?.ms ?? BLOCK_RENAME_BUDGET.ms,
  };
  const started = Date.now();
  const skipped: { nodeId: string; reason: string }[] = [];
  let written = 0;
  let done = true;
  for (const [i, p] of changing.entries()) {
    if (i >= budget.nodes || Date.now() - started >= budget.ms) {
      done = false;
      break;
    }
    try {
      await write(store, p, options.actor);
      written++;
      tally(p);
    } catch (e) {
      skipped.push({ nodeId: p.id, reason: reasonOf(e) });
    }
  }
  const snapshot =
    done && (written > 0 || options.continued)
      ? await store.createSnapshot(siteId, {
          actor: options.actor,
          reason: "manual",
          label: `blocks rename ${from} → ${to}`,
          metadata: { "cloudhal.migration": BLOCK_RENAME_MIGRATION },
        })
      : undefined;
  return {
    ...base,
    dryRun: false,
    done,
    written,
    skipped,
    ...(snapshot ? { snapshotId: snapshot.id } : {}),
  };
}
