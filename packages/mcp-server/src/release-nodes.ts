/**
 * The nodes a release names (RFC-0008 §6.1): a node of the working copy, the live snapshot's refs,
 * and a pinned version's body, read from the working copy when it is that version, else from the
 * snapshot blob under the release's site key first (RFC-0059 §4.3). Re-exported by `schedules.ts`.
 */
import type { NodeRef, Release, Site } from "@cloudhal/core-contracts";
import { nodeHash, type SiteGraphStore } from "@cloudhal/core-ts";
import type { StoredReleaseItem } from "@cloudhal/schedules";

/** A node of the working copy by kind and id (undefined when it is gone). */
export async function workingNode(
  graph: SiteGraphStore,
  kind: string,
  id: string,
): Promise<{ id: string; siteId?: string; rev: number } | undefined> {
  switch (kind) {
    case "page":
      return graph.getPage(id);
    case "contentEntry":
      return graph.getContentEntry(id);
    case "taxonomy":
      return graph.getTaxonomy(id);
    case "term":
      return graph.getTerm(id);
    case "redirect":
      return graph.getRedirect(id);
    case "menu":
      return graph.getMenu(id);
    case "asset":
      return graph.getAsset(id);
    case "site":
      return graph.getSite(id);
    default:
      return undefined;
  }
}

/** The live snapshot's node refs (empty when nothing is live yet). */
export async function liveRefs(graph: SiteGraphStore, site: Site): Promise<NodeRef[]> {
  if (!site.publishedSnapshotId) return [];
  return (await graph.getSnapshot(site.publishedSnapshotId))?.nodes ?? [];
}

/** A release's items with its site, under whose key earlier versions are read (RFC-0059 §4.3). */
export interface ReleaseItems {
  readonly release: Pick<Release, "siteId">;
  readonly items: readonly Pick<StoredReleaseItem, "item" | "deps">[];
}

/**
 * A node version's body: the working copy when it is that version, else the snapshot blob, read
 * under `siteId`'s key first (RFC-0059 §4.3).
 */
export async function nodeVersion<T = unknown>(
  graph: SiteGraphStore,
  siteId: string,
  ref: Pick<NodeRef, "id" | "kind" | "rev" | "hash">,
): Promise<T | undefined> {
  const working = await workingNode(graph, ref.kind, ref.id);
  if (working && (await nodeHash(working)) === ref.hash) return working as T;
  try {
    return (await graph.readSnapshotNode({ ...ref } as NodeRef, siteId)) as T;
  } catch {
    return undefined;
  }
}
