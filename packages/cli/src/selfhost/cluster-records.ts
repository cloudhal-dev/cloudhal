/**
 * The workerd cluster's records in the bucket, as far as #414 needs them. From workerd's source:
 *
 * - The cluster's bucket URL is `s3://<bucket>/<CLOUDHAL_S3_PREFIX>cluster` (workerd-config.ts),
 *   and workerd appends the layout version: `open_bucket` opens `<prefix>/v1`
 *   (cluster.rs:52 and :598-599@v1.20261203.1), with slashes normalized (bucket.rs:560).
 * - Each Durable Object has one record at `do/<namespace hash>/<actor hex>/…` (lib.rs:170). Up
 *   to v1.20261201.1 it is `own.json` (ownership.rs:134-135@v1.20261201.1); from v1.20261202.1 it
 *   is `leader.json` (leadership.rs:135-136@v1.20261203.1). The body is the same JSON,
 *   `{node, epoch, from}` (`OwnerRecord`, ownership.rs:34@v1.20261201.1; `LeaderRecord`,
 *   leadership.rs:34@v1.20261203.1), and no source of the new version reads `own.json`.
 * - Each instance keeps a lease at `nodes/<node>.json` (registry.rs:84-85@v1.20261203.1,
 *   :75-76@v1.20261201.1), a `NodeRecord` whose `expires_ms` (Unix milliseconds, the writer's
 *   clock) it renews; a peer is live while `expires_ms > now` (registry.rs:275-279 and
 *   :326@v1.20261203.1). A clean stop writes `expires_ms: 0` (`deregister`, registry.rs:222-232);
 *   a killed instance's lease runs out after `Timing::DEFAULT.lease_ms`, 20 s (logic/lease.rs:79).
 *
 * Node built-ins only (main.ts).
 */

import { type S3Target, s3Request } from "./s3.ts";
import { listKeys } from "./s3-list.ts";

/** The cluster's root in the bucket: `<prefix>cluster/v1/`. */
export const clusterRoot = (prefix: string): string => `${prefix}cluster/v1/`;

export const OLD_RECORD = "own.json";
export const NEW_RECORD = "leader.json";

/** Each Durable Object's records, by its folder `do/<ns>/<actor>` under the cluster's root. */
export interface ObjectRecords {
  /** `own.json` and no `leader.json`: written before 1.20261202.1, to migrate (case a). */
  readonly old: string[];
  /**
   * Both, with the same bytes: a migration copied the record and stopped before deleting
   * `own.json`. No newer workerd claimed the object since (a claim rewrites `leader.json` with
   * the next epoch), so finishing the move is safe.
   */
  readonly copied: string[];
  /** Both, different: a newer workerd ran on the bucket before it was migrated (case b). */
  readonly both: string[];
  /** `leader.json` only: current. */
  readonly current: number;
}

/** `do/<ns>/<actor>` and the record's name, for a key that is exactly one object's record. */
function recordOf(relative: string): { folder: string; name: string } | undefined {
  if (!relative.startsWith("do/")) return undefined;
  const ns = relative.indexOf("/", 3);
  if (ns <= 3) return undefined;
  const actor = relative.indexOf("/", ns + 1);
  if (actor <= ns + 1) return undefined;
  const name = relative.slice(actor + 1);
  if (name !== OLD_RECORD && name !== NEW_RECORD) return undefined;
  return { folder: relative.slice(0, actor), name };
}

/**
 * Every object's records under `root` (one listing of `do/`, paged). Logs and snapshots under an
 * object's folder are listed too and skipped: a key counts only at `do/<ns>/<actor>/<record>`.
 */
export async function scanObjectRecords(t: S3Target, root: string): Promise<ObjectRecords> {
  const own = new Set<string>();
  const leader = new Set<string>();
  for await (const key of listKeys(t, `${root}do/`)) {
    const r = recordOf(key.slice(root.length));
    if (r) (r.name === OLD_RECORD ? own : leader).add(r.folder);
  }
  const old: string[] = [];
  const copied: string[] = [];
  const both: string[] = [];
  for (const folder of [...own].sort()) {
    if (!leader.has(folder)) old.push(folder);
    else ((await sameRecord(t, `${root}${folder}`)) ? copied : both).push(folder);
  }
  return { old, copied, both, current: leader.size - copied.length - both.length };
}

/** Whether `<folder>/own.json` and `<folder>/leader.json` both exist and hold the same bytes. */
export async function sameRecord(t: S3Target, folder: string): Promise<boolean> {
  const [a, b] = await Promise.all([
    s3Request(t, "GET", `${folder}/${OLD_RECORD}`),
    s3Request(t, "GET", `${folder}/${NEW_RECORD}`),
  ]);
  return a.status === 200 && b.status === 200 && a.text === b.text;
}

export interface NodeLease {
  readonly node: string;
  readonly address: string;
  readonly expiresMs: number;
}

/** What an unreadable lease is taken as: live, so nothing runs past an instance we cannot read. */
export const UNREADABLE = Number.MAX_SAFE_INTEGER;

/** Every lease under `<root>nodes/`, read now. */
export async function readLeases(t: S3Target, root: string): Promise<NodeLease[]> {
  const out: NodeLease[] = [];
  for await (const key of listKeys(t, `${root}nodes/`)) {
    const file = key.slice(`${root}nodes/`.length);
    if (!file.endsWith(".json") || file.includes("/")) continue;
    const node = file.slice(0, -".json".length);
    const r = await s3Request(t, "GET", key);
    if (r.status === 404) continue; // deleted since the listing (registry.rs prunes dead ones)
    let expiresMs = UNREADABLE;
    let address = "?";
    if (r.status === 200) {
      try {
        const record = JSON.parse(r.text) as { expires_ms?: unknown; address?: unknown };
        if (typeof record.expires_ms === "number") expiresMs = record.expires_ms;
        if (typeof record.address === "string") address = record.address;
      } catch {
        // unreadable: taken as live
      }
    }
    out.push({ node, address, expiresMs });
  }
  return out;
}

/**
 * How long after its expiry a lease still counts as live here: the instance's clock and this
 * one's may differ, and a migration that runs a few seconds late costs nothing.
 */
export const CLOCK_MARGIN_MS = 10_000;

/** The leases that may still be live at `now` (with `CLOCK_MARGIN_MS`). */
export function liveLeases(leases: readonly NodeLease[], now: number): NodeLease[] {
  return leases.filter((l) => l.expiresMs + CLOCK_MARGIN_MS > now);
}
