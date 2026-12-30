/**
 * Whether a site is too large for the one-answer bundle on Cloudflare (RFC-0063 "Compatibility",
 * #979), found out before the bundle is read. Worker-safe.
 *
 * It must never refuse a site that route can carry, so it counts only what is certain to fail, from
 * row counts and lengths, each a lower bound of what the bundle takes. A site under these limits
 * can still fail, as it did before; there the CLI that reads pages is the answer too.
 *
 * - **D1** answers at most 50 MB per query (read as MiB, the larger reading), and the bundle reads
 *   all nodes in one and all snapshots in another.
 * - **Calls.** A request may make 10,000 to D1 and R2 on the Paid plan, and the bundle reads each
 *   body on its own: at least as many as its largest snapshot has nodes. Workers Free allows 1,000,
 *   but the Worker cannot tell its plan, so a Free site between the two is not refused here.
 * - **Memory.** An isolate has 128 MB, and holds everything twice when it answers: the rows and
 *   bodies, and the JSON text made of them. UTF-8 takes at most two bytes for each byte of the
 *   string it becomes (`é` is one byte in a Latin-1 string), so twice the strings is at least the
 *   UTF-8 length once. Of the history's bodies only the largest snapshot's are counted, whose sizes
 *   its row has. `@1` adds each snapshot's node list as plain ASCII text, which counts whole, twice.
 */
import type { SqlDriver } from "@cloudhal/storage";
import { SITE_BUNDLE_FORMAT, type SiteBundleFormat } from "../sync-bundle.ts";
import { SYNC_PAGES_CLI } from "./types.ts";

const MIB = 1024 * 1024;

export interface BundleLimits {
  readonly resultBytes: number;
  readonly calls: number;
  readonly memoryBytes: number;
}

export const CLOUDFLARE_LIMITS: BundleLimits = {
  resultBytes: 50 * MIB,
  calls: 10_000,
  memoryBytes: 128 * MIB,
};

/** The shortest a node ref can be in an `@1` snapshot's `nodes`: its keys, its hash, an id. */
const REF_BYTES = 110;

const mb = (bytes: number) => `${Math.round(bytes / 1e6)} MB`;

/** What does not fit, in a few words; undefined when the bundle may fit. Two reads, no body. */
export async function bundleOverLimit(
  sql: SqlDriver,
  siteId: string,
  format: SiteBundleFormat,
  limits: BundleLimits = CLOUDFLARE_LIMITS,
): Promise<string | undefined> {
  const nodes = await sql.get<{ bytes: number }>(
    "SELECT coalesce(sum(octet_length(body)), 0) AS bytes FROM nodes WHERE site_id = ?",
    [siteId],
  );
  const nodeBytes = nodes?.bytes ?? 0;
  if (nodeBytes > limits.resultBytes) return `${mb(nodeBytes)} of nodes`;
  // `refs`: only of the rows that store no node list, whose text the bundle has to add.
  const history = await sql.get<{ bytes: number; refs: number; nodes: number; bodies: number }>(
    `SELECT coalesce(sum(size), 0) AS bytes, coalesce(max(node_count), 0) AS nodes, coalesce(max(body_bytes), 0) AS bodies,
  coalesce(sum(CASE WHEN size < ${REF_BYTES} * node_count THEN node_count ELSE 0 END), 0) AS refs
FROM (SELECT octet_length(body) AS size, node_count, body_bytes FROM snapshots
  WHERE site_id = ? AND squashed_into IS NULL)`,
    [siteId],
  );
  if (!history) return undefined;
  if (history.bytes > limits.resultBytes) return `${mb(history.bytes)} of snapshots`;
  if (history.nodes > limits.calls) return `${history.nodes} nodes in one snapshot`;
  const lists = format === SITE_BUNDLE_FORMAT ? 2 * REF_BYTES * history.refs : 0;
  const memory = nodeBytes + history.bytes + history.bodies + lists;
  return memory > limits.memoryBytes ? `over ${mb(memory)} of nodes and history` : undefined;
}

/**
 * The refusal's message. A CLI from before the pages prints the first 300 characters of the answer
 * as they are, so it says what to do in fewer.
 */
export const bundleTooLarge = (reason: string): string =>
  `this site is too large to pull in one piece (${reason}). Install @cloudhal/cli ${SYNC_PAGES_CLI} or later, which reads it in pages, and run the command again`;
