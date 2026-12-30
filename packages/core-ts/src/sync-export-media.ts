/**
 * The media a copy of a site needs: the blob assets of its current nodes and of every snapshot,
 * minus taken-down content. One rule for `exportSite` and a pull in pages (`export-pages/`);
 * `bundleMedia` in packages/cli/src/commands/archive-bundle.ts rebuilds it from an archive, so keep
 * the two in step (export-cli.test.ts compares them). `restoreBundle` shares `blobMedia`.
 * Worker-safe.
 */
import type { Asset } from "@cloudhal/core-contracts";
import type { BundleMedia, NodeRow, SnapshotTreeRow } from "./sync-bundle.ts";
import { freshRefs, type StoredTrees } from "./sync-export-trees.ts";
import { blobMedia } from "./sync-restore.ts";

export interface HistoryMediaInput {
  /** The snapshots, oldest first, and their trees. */
  readonly rows: readonly SnapshotTreeRow[];
  readonly stored: StoredTrees;
  /** The current nodes. */
  readonly nodes: readonly NodeRow[];
  /** The content the site's ledger has taken down. */
  readonly purged: ReadonlySet<string>;
  /** A node body's text; empty when it is nowhere to be found. */
  readonly read: (hash: string) => Promise<string>;
}

/**
 * The media, by hash. Where two versions of an asset describe one content differently, the newest
 * snapshot's entry counts: this reads from there back and keeps the first entry it meets.
 */
export async function historyMedia(input: HistoryMediaInput): Promise<BundleMedia[]> {
  const media = new Map<string, BundleMedia>();
  const addAsset = (body: string) => {
    const m = blobMedia(JSON.parse(body) as Asset);
    if (m && !input.purged.has(m.sha256) && !media.has(m.sha256)) media.set(m.sha256, m);
  };
  const read = new Set<string>();
  for (const refs of freshRefs([...input.rows].reverse(), input.stored))
    for (const n of refs.reverse()) {
      if (n.kind !== "asset" || read.has(n.hash)) continue;
      read.add(n.hash);
      const text = await input.read(n.hash);
      if (text) addAsset(text);
    }
  for (const n of [...input.nodes].reverse()) if (n.kind === "asset") addAsset(n.body);
  return [...media.values()].sort((a, b) => a.sha256.localeCompare(b.sha256));
}
