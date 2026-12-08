/**
 * Filing a page proposal's row (RFC-0058 §6, phase C3), as `proposal-branch.ts` files bodies':
 * a `proposal` is a row of its own; a `run_branch` is the run's one open proposal on the page, a
 * write appended to it by one statement guarded on the writes it read (hard rule 4: no
 * transactions), so two rooms never lose each other's writes.
 *
 * Each write is filed once: its id is minted by the store's `newId`, which a live room seeds from
 * the request (`seededIds`), so a request filed again finds its write already in the branch, or
 * its proposal's id taken by the row it filed (`ON CONFLICT DO NOTHING`), and files nothing.
 */
import type { SqlDriver } from "@cloudhal/storage";
import { sameShape } from "../live/page-shape.ts";
import { BRANCH_OPS_MAX } from "../proposal-branch.ts";
import {
  type PageProposal,
  type PageProposalPatch,
  type PageProposalRow,
  pageProposalOf,
  shapesOf,
} from "./types.ts";

/** Insert `p` (one write). The row as it is: `p`, or the one already filed under its id. */
export async function insertProposal(
  sql: SqlDriver,
  p: PageProposal,
): Promise<PageProposal | undefined> {
  const r = await sql.run(
    `INSERT INTO page_proposals (id, site_id, node_id, base_rev, ops, actor, run_id, landing, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?) ON CONFLICT (id) DO NOTHING`,
    [
      p.id,
      p.siteId,
      p.nodeId,
      p.baseRev,
      JSON.stringify(p.patches),
      JSON.stringify(p.actor),
      p.runId ?? null,
      p.landing,
      p.createdAt,
    ],
  );
  if (r.changes === 1) return p;
  const kept = await sql.get<PageProposalRow>("SELECT * FROM page_proposals WHERE id = ?", [p.id]);
  const filed = kept ? pageProposalOf(kept) : undefined;
  const mine = p.patches[0]?.id;
  return filed?.patches.some((x) => x.id === mine) ? filed : undefined;
}

/** The run's open branch on the page, if any. */
export function openPageBranch(
  sql: SqlDriver,
  key: { siteId: string; runId: string; nodeId: string },
): Promise<PageProposalRow | undefined> {
  return sql.get<PageProposalRow>(
    `SELECT * FROM page_proposals WHERE site_id = ? AND run_id = ? AND node_id = ?
       AND landing = 'run_branch' AND status = 'open' ORDER BY created_at DESC, id DESC LIMIT 1`,
    [key.siteId, key.runId, key.nodeId],
  );
}

/**
 * Appends `patch` to the branch read as `open` (its shape left out when it equals the last
 * write's). The proposal as written; `undefined` when the branch changed or closed since it was
 * read, `full` past `BRANCH_OPS_MAX` operations.
 */
export async function appendToPageBranch(
  sql: SqlDriver,
  open: PageProposalRow,
  patch: PageProposalPatch,
): Promise<PageProposal | "full" | undefined> {
  const had = pageProposalOf(open);
  if (had.patches.some((p) => p.id === patch.id)) return had;
  const count = had.patches.reduce((n, p) => n + p.ops.length, 0);
  if (count + patch.ops.length > BRANCH_OPS_MAX) return "full";
  const last = shapesOf(had.patches).at(-1);
  const { shape, ...rest } = patch;
  const lean = last && shape && sameShape(last, shape) ? rest : patch;
  const merged = JSON.stringify([...had.patches, lean]);
  const r = await sql.run(
    "UPDATE page_proposals SET ops = ? WHERE id = ? AND status = 'open' AND ops = ?",
    [merged, open.id, open.ops],
  );
  return r.changes === 1 ? { ...had, patches: [...had.patches, lean] } : undefined;
}
