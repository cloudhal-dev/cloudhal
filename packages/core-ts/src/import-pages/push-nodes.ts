/**
 * Which nodes a push stages (RFC-0063 §3, #986): those that differ from the target's, with the
 * hash the target had when they were read. Worker-safe.
 */
import type { Site } from "@cloudhal/core-contracts";
import type { NodeRefRow } from "../export-pages/types.ts";
import { siteFieldDefinitions } from "../media/field-refs.ts";
import { nodeAssetRefs } from "../media/refs-rebuild.ts";
import type { NodeRow } from "../sync-bundle.ts";
import { keepTargetSettings } from "../sync-published.ts";
import { redefinedCollections } from "./site.ts";
import type { StagedNode } from "./types.ts";

/** The target's nodes as the push read them. */
export interface TargetNodes {
  /** By id; empty when it has no such site. */
  readonly refs: ReadonlyMap<string, Pick<NodeRefRow, "hash">>;
  readonly site: NodeRow | undefined;
}

export interface NodesToPush {
  /** The site's node first, when it is among them. */
  readonly staged: readonly StagedNode[];
  /** Those whose content is another one: what a push without `--replace` refuses to overwrite. */
  readonly differing: readonly string[];
  /** The snapshot a written site node points production at. */
  readonly published: string | undefined;
}

/** Unchanged nodes that refer to an asset the target lacks: `asset_refs` could not name it yet. */
function nodesOfNewAssets(rows: readonly NodeRow[], target: TargetNodes, site: Site): Set<string> {
  const added = new Set(
    rows.flatMap((n) => (n.kind === "asset" && !target.refs.has(n.id) ? [n.id] : [])),
  );
  if (added.size === 0) return new Set();
  const defs = siteFieldDefinitions(site);
  return new Set(
    rows.flatMap((n) => (nodeAssetRefs(defs, n).some((r) => added.has(r.assetId)) ? [n.id] : [])),
  );
}

export async function nodesToPush(
  siteId: string,
  nodes: readonly NodeRow[],
  target: TargetNodes,
): Promise<NodesToPush> {
  const { refs, site: own } = target;
  // As the target will write it, so that an older publish pointer alone is no difference.
  const rows = await keepTargetSettings(nodes, own ? [own] : [], siteId, {
    published: true,
    history: true,
  });
  const written = rows.find((n) => n.id === siteId && n.kind === "site");
  if (!written) throw new Error(`source has no site ${siteId}`);
  const site = JSON.parse(written.body) as Site;
  const differs = (n: NodeRow) => refs.get(n.id)?.hash !== n.hash;
  const here = new Set(rows.map((n) => n.id));
  const deleted = [...refs.keys()].filter((id) => !here.has(id));
  const differing = [...rows.filter(differs).map((n) => n.id), ...deleted];

  // What an unchanged entry refers to is read with the definitions, which this push may change.
  const redefined =
    own && differs(written) ? redefinedCollections(JSON.parse(own.body) as Site, site) : [];
  const again = own ? nodesOfNewAssets(rows, target, site) : new Set<string>();
  const inRedefined = (n: NodeRow) =>
    n.kind === "contentEntry" && redefined.some((c) => n.key.startsWith(`${c}:`));
  const given = new Map(nodes.map((n) => [n.id, n]));
  const stage = (n: NodeRow): StagedNode => ({
    id: n.id,
    base: refs.get(n.id)?.hash ?? null,
    // The site as it is here: the target keeps its own settings on it.
    node: given.get(n.id) as NodeRow,
  });
  const staged = rows.filter(
    (n) => n !== written && (differs(n) || again.has(n.id) || inRedefined(n)),
  );
  return {
    staged: [
      ...(differs(written) ? [stage(written)] : []),
      ...staged.map(stage),
      ...deleted.map((id) => ({ id, base: refs.get(id)?.hash as string, node: null })),
    ],
    differing,
    published: differs(written) ? site.publishedSnapshotId : undefined,
  };
}
