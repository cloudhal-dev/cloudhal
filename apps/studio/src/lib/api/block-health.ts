/**
 * RFC-0051 §4: the blocks a site no longer draws (`GET …/broken-blocks`) and their repair (`POST
 * …/broken-blocks/repair`), for the block health screen and the editors' banner. Imported directly
 * by those lazy screens, not through the `api` barrel, so the shell never carries it (`LAZY_ONLY`).
 */
import { query, request } from "./http.ts";

export type BrokenBlockReason = "unknown" | "props" | "structure" | "removed";
export type BrokenNodeKind = "site" | "page" | "contentEntry";

/** One block or component that does not draw (core-ts `BrokenBlock`). */
export interface BrokenBlock {
  nodeId: string;
  nodeKind: BrokenNodeKind;
  title: string;
  /** `sections/<id>`, `footer`, `body` or `fields/<key>`. */
  where: string;
  componentId: string;
  /** The component or block type as stored. */
  component?: string;
  reason: BrokenBlockReason;
  issues: string[];
  /** A repair (migrations, then the deterministic fixes) makes it draw. */
  migratable: boolean;
}

export interface BrokenBlocksPage {
  siteId: string;
  state: "draft" | "published";
  catalogVersion: string;
  /** The site Worker has not confirmed its blocks: the theme's own blocks were not judged. */
  unconfirmed: boolean;
  blocks: BrokenBlock[];
  /** Nodes read in this call, and in the site. */
  scanned: number;
  nodes: number;
  nextCursor?: string;
}

export interface RepairResult {
  siteId: string;
  dryRun: boolean;
  repaired: { nodeId: string; nodeKind: BrokenNodeKind; title: string; fixed: string[] }[];
  /** What it could not fix: by hand. */
  left: BrokenBlock[];
  /** Nodes changed meanwhile (their revision moved) or refused by the store. */
  skipped: { nodeId: string; reason: string }[];
  written: number;
  nextCursor?: string;
  snapshotId?: string;
}

export interface BrokenBlocksQuery {
  state?: "draft" | "published";
  cursor?: string;
  limit?: number;
  /** Only these nodes (an editor's page or entry). */
  nodeIds?: readonly string[];
}

export const blockHealthApi = {
  list: (siteId: string, q: BrokenBlocksQuery = {}) => {
    const search = new URLSearchParams(query({ state: q.state, cursor: q.cursor, limit: q.limit }));
    for (const id of q.nodeIds ?? []) search.append("nodeId", id);
    const text = search.toString();
    return request<BrokenBlocksPage>(`/api/sites/${siteId}/broken-blocks${text ? `?${text}` : ""}`);
  },
  /** Writes the drafts only; one snapshot; never publishes. */
  repair: (siteId: string, body: { nodeIds?: readonly string[]; cursor?: string } = {}) =>
    request<RepairResult>(`/api/sites/${siteId}/broken-blocks/repair`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
};

/** Query keys: the screen's pages, and one node's list in an editor. */
export const blockHealthKeys = {
  all: (siteId: string) => ["broken-blocks", siteId] as const,
  node: (siteId: string, nodeId: string, rev: number) =>
    ["broken-blocks", siteId, "node", nodeId, rev] as const,
};
