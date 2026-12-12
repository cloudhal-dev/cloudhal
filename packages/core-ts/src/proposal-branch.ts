/**
 * Run branches (RFC-0058 §6, phase B4b): when a run's writes land while a person works on the
 * body, its operations gather into one proposal per run per body (`body_proposals.landing =
 * 'run_branch'`, `run_id`), reviewed and accepted like any proposal. Appending is one statement,
 * guarded on the operations it read (hard rule 4: no transactions), so two rooms never lose each
 * other's operations; the caller reads again and retries.
 */
import type { SqlDriver } from "@cloudhal/storage";
import { type BodyOp, MAX_BODY_OPS } from "./body-ops.ts";

/** Operations one branch holds; past this the run starts another branch on the body. */
export const BRANCH_OPS_MAX = 2_000;

/**
 * Operations one accept or preview of a body proposal applies at most (#739): a run branch's
 * whole (its operations were checked one by one as they were filed), else `MAX_BODY_OPS`.
 */
export const decisionOpsMax = (landing: string | undefined): number =>
  landing === "run_branch" ? BRANCH_OPS_MAX : MAX_BODY_OPS;

/** The columns of an open branch the append needs (the rest of `body_proposals`' row rides along). */
export interface BranchRow extends Record<string, unknown> {
  id: string;
  ops: string;
  base: string;
}

/** The run's open branch on the body (an article's, or a page's rich-text section), if any. */
export function openBranch(
  sql: SqlDriver,
  key: { siteId: string; runId: string; nodeId: string; sectionId?: string | undefined },
): Promise<BranchRow | undefined> {
  return sql.get<BranchRow>(
    `SELECT * FROM body_proposals WHERE site_id = ? AND run_id = ? AND node_id = ? AND COALESCE(section_id, '') = ?
       AND landing = 'run_branch' AND status = 'open' ORDER BY created_at DESC, id DESC LIMIT 1`,
    [key.siteId, key.runId, key.nodeId, key.sectionId ?? ""],
  );
}

/**
 * Appends `ops` to the branch read as `open`, with the hashes `base` of what they name (a block
 * the branch named before keeps its first hash). The row as written, `undefined` when the branch
 * changed or closed since it was read, or `full`.
 */
export async function appendToBranch(
  sql: SqlDriver,
  open: BranchRow,
  ops: readonly BodyOp[],
  base: Readonly<Record<string, string>>,
): Promise<BranchRow | "full" | undefined> {
  const had = JSON.parse(open.ops) as BodyOp[];
  if (had.length + ops.length > BRANCH_OPS_MAX) return "full";
  const merged = JSON.stringify([...had, ...ops]);
  const mergedBase = JSON.stringify({ ...base, ...(JSON.parse(open.base) as object) });
  const r = await sql.run(
    "UPDATE body_proposals SET ops = ?, base = ? WHERE id = ? AND status = 'open' AND ops = ?",
    [merged, mergedBase, open.id, open.ops],
  );
  return r.changes === 1 ? { ...open, ops: merged, base: mergedBase } : undefined;
}

/**
 * Indexes of operations whose block an earlier operation of the same branch already changed or
 * named: the agent wrote them against the room's node, where the earlier ones never applied, so
 * their `ifHash` is the first one's and cannot hold once that one is accepted.
 */
export function repeatedTargets(ops: readonly BodyOp[]): Set<number> {
  const named = new Set<string>();
  const out = new Set<number>();
  ops.forEach((op, i) => {
    if (op.op !== "insert" && named.has(op.block)) out.add(i);
    if (op.op !== "insert") named.add(op.block);
  });
  return out;
}
