/**
 * #414: `migrate-bucket` moves each Durable Object's cluster record from `own.json` (workerd up
 * to 1.20261201.1) to `leader.json` (1.20261202.1 and later). The bodies are the same JSON, so
 * this is a rename (cluster-records.ts has the source lines). With every instance stopped, the
 * record names a dead leader, and the first claim of the new version takes the object over at
 * the next epoch and recovers its log, as after any failover (`Leadership::claim`,
 * leadership.rs:223-280@v1.20261203.1).
 *
 * 1. List `do/` once. Objects with `leader.json` only are current. Objects with both records
 *    and different bytes (case b) are reported and left alone: a newer workerd ran on them
 *    unmigrated, and only the backup can say which record is right. Both with the same bytes
 *    are a move that stopped before its delete, and are finished like the others.
 * 2. With nothing to move, stop there: nothing is written, so no lease matters. Otherwise refuse
 *    while any node lease under `nodes/` may be live (an instance still runs).
 * 3. For each object to move: read `own.json`, write its bytes to `leader.json` with
 *    `If-None-Match: *`, read `leader.json` back, and only when it holds those bytes delete
 *    `own.json`. A refused precondition (412, or 409 from a store racing two writers) is a
 *    `leader.json` written since the listing: the same bytes (a run beside this one) finish the
 *    move, other bytes are case b and keep `own.json`. A store that rejects the header outright
 *    (501 or `NotImplemented`) stops the run before anything else is written: workerd's cluster
 *    needs that header too. A store that ignores it cannot overwrite anything here, because no
 *    instance runs and the listing found no `leader.json`; the read-back catches the rest.
 * 4. Read the leases again: an instance that started meanwhile makes the run fail loudly.
 *
 * Re-running after a success finds nothing to move. Node built-ins only (main.ts).
 */
import {
  liveLeases,
  NEW_RECORD,
  type NodeLease,
  OLD_RECORD,
  readLeases,
  scanObjectRecords,
  UNREADABLE,
} from "./cluster-records.ts";
import { type S3Target, s3Request, xmlTag } from "./s3.ts";

export interface MigrateOptions {
  readonly dryRun: boolean;
  /** Unix milliseconds (default `Date.now`). */
  readonly now?: () => number;
}

export interface MigrateReport {
  /** Moved to `leader.json` (with `dryRun`: would be). */
  readonly moved: number;
  /** Already on `leader.json` only. */
  readonly current: number;
  /** Folders `do/<ns>/<actor>` with both records, or whose `leader.json` is not the copy. */
  readonly conflicts: readonly string[];
  /** Folders whose `own.json` is not a record (kept). */
  readonly unreadable: readonly string[];
}

const ISO = (ms: number) => new Date(ms).toISOString();

function liveMessage(live: readonly NodeLease[], when: "before" | "after"): string {
  const lines = live.map((l) =>
    l.expiresMs === UNREADABLE
      ? `  - ${l.node} (${l.address}): its lease cannot be read`
      : `  - ${l.node} (${l.address}): lease until ${ISO(l.expiresMs)}`,
  );
  const head =
    when === "before"
      ? "migrate-bucket: an instance may still be running on this bucket; stop every instance first (a killed one's lease runs out about 20 s after it stopped)"
      : "migrate-bucket: an instance started on this bucket during the migration; stop every instance, restore the store from its backup and run migrate-bucket again";
  return `${head}:\n${lines.join("\n")}`;
}

/** A record's body as workerd writes it: `{node, epoch, from}`. */
function isRecord(text: string): boolean {
  try {
    const r = JSON.parse(text) as Record<string, unknown>;
    return (
      typeof r === "object" &&
      r !== null &&
      typeof r.node === "string" &&
      Number.isInteger(r.epoch) &&
      Number.isInteger(r.from)
    );
  } catch {
    return false;
  }
}

type Moved = "moved" | "conflict" | "unreadable" | "gone";

const CONDITIONAL_UNSUPPORTED =
  "migrate-bucket: the store refused a conditional write (If-None-Match: *), which workerd's cluster needs as well (docs/guides/self-host.md#the-store); nothing more was written";

async function moveRecord(t: S3Target, folder: string): Promise<Moved> {
  const oldKey = `${folder}/${OLD_RECORD}`;
  const newKey = `${folder}/${NEW_RECORD}`;
  const read = await s3Request(t, "GET", oldKey);
  if (read.status === 404) return "gone"; // moved by a run beside this one
  if (read.status !== 200)
    throw new Error(`migrate-bucket: reading ${oldKey} answered ${read.status}`);
  if (!isRecord(read.text)) return "unreadable";
  const put = await s3Request(t, "PUT", newKey, {
    headers: { "if-none-match": "*", "content-type": "application/json" },
    body: read.text,
  });
  const code = xmlTag(put.text, "Code");
  const refused = put.status === 412 || put.status === 409;
  if (!refused && (put.status === 501 || code === "NotImplemented"))
    throw new Error(CONDITIONAL_UNSUPPORTED);
  if (!refused && put.status !== 200)
    throw new Error(`migrate-bucket: writing ${newKey} answered ${put.status} ${code ?? ""}`);
  const back = await s3Request(t, "GET", newKey);
  if (back.status !== 200 || back.text !== read.text) return "conflict";
  const del = await s3Request(t, "DELETE", oldKey);
  if (del.status !== 204 && del.status !== 200 && del.status !== 404)
    throw new Error(`migrate-bucket: deleting ${oldKey} answered ${del.status}`);
  return "moved";
}

/** The migration of the cluster rooted at `root` (`<prefix>cluster/v1/`); see the module comment. */
export async function migrateBucket(
  t: S3Target,
  root: string,
  o: MigrateOptions,
): Promise<MigrateReport> {
  const now = o.now ?? Date.now;
  const found = await scanObjectRecords(t, root);
  const todo = [...found.old, ...found.copied].sort();
  const conflicts = [...found.both];
  const unreadable: string[] = [];
  if (todo.length === 0) return { moved: 0, current: found.current, conflicts, unreadable };
  const before = liveLeases(await readLeases(t, root), now());
  if (before.length > 0) throw new Error(liveMessage(before, "before"));
  let moved = 0;
  for (const folder of todo) {
    if (o.dryRun) {
      moved++;
      continue;
    }
    const r = await moveRecord(t, `${root}${folder}`);
    if (r === "moved") moved++;
    else if (r === "conflict") conflicts.push(folder);
    else if (r === "unreadable") unreadable.push(folder);
  }
  if (!o.dryRun) {
    const after = liveLeases(await readLeases(t, root), now());
    if (after.length > 0) throw new Error(liveMessage(after, "after"));
  }
  return { moved, current: found.current, conflicts: conflicts.sort(), unreadable };
}

/** The report for the operator; the exit code is 1 when anything was left for them. */
export function reportLines(r: MigrateReport, dryRun: boolean): { lines: string[]; code: number } {
  const lines = [
    `migrate-bucket: ${dryRun ? "would move" : "moved"} ${r.moved} own.json → leader.json; ${r.current} already on leader.json`,
  ];
  if (r.conflicts.length > 0) {
    lines.push(
      `migrate-bucket: ${r.conflicts.length} ${r.conflicts.length === 1 ? "object has" : "objects have"} both own.json and leader.json with different contents and ${r.conflicts.length === 1 ? "was" : "were"} left as ${r.conflicts.length === 1 ? "it is" : "they are"}: a workerd of 1.20261202.1 or later ran on this bucket before it was migrated. Restore the store from the backup taken before the upgrade and run migrate-bucket again (docs/guides/self-host.md#upgrades):`,
      ...r.conflicts.slice(0, 20).map((f) => `  - ${f}`),
    );
    if (r.conflicts.length > 20) lines.push(`  - … and ${r.conflicts.length - 20} more`);
  }
  if (r.unreadable.length > 0)
    lines.push(
      `migrate-bucket: ${r.unreadable.length} own.json ${r.unreadable.length === 1 ? "file is not a cluster record and was" : "files are not cluster records and were"} kept:`,
      ...r.unreadable.slice(0, 20).map((f) => `  - ${f}/${OLD_RECORD}`),
    );
  return { lines, code: r.conflicts.length + r.unreadable.length > 0 ? 1 : 0 };
}
