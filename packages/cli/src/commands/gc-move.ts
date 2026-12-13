/**
 * `cloudhal gc --move-bodies [--remote] [--site <id>] [--dry-run]` (RFC-0059 §4.3, 3a-B2, #766):
 * copies under the site's key (`nodes/<siteId>/<hash>.json`) the old global bodies
 * (`nodes/<hash>.json`) its working copy, snapshot buckets and open releases still name, so the
 * sweep can account for them. Runs `moveBodies` until the pass is finished: on the project's SQLite
 * and blob folder, or with `--remote` on the deployment (`POST /api/admin/gc/move-bodies`,
 * deployment token), each run within that plan's budget. A pass stopped half-way (a crash, a
 * signal) goes on where it stopped next time: the cursor is kept in `gc_moves`. Nothing is ever
 * deleted. `--dry-run` copies nothing and keeps no cursor; it counts what a pass would copy.
 * Prints the counts: copied, already there, missing (named, but under neither key).
 */
import path from "node:path";
import {
  MOVE_BODIES_BUDGETS,
  type MoveBodiesCounts,
  type MoveBodiesResult,
  moveBodies,
} from "@cloudhal/core-ts";
import { openLocalStore } from "@cloudhal/core-ts/local";
import { readProjectConfig } from "../config.ts";
import { brief, deployment, type SyncOptions } from "./sync.ts";

export interface MoveBodiesCliOptions extends SyncOptions {
  readonly remote?: boolean;
  readonly dryRun?: boolean;
  readonly siteId?: string;
  readonly log?: (line: string) => void;
}

export interface MoveBodiesCliResult {
  readonly where: "local" | "remote";
  readonly siteId: string;
  readonly dryRun: boolean;
  /** Runs it took to finish the pass. */
  readonly runs: number;
  /** This invocation's counts. */
  readonly counts: MoveBodiesCounts;
  /** The whole pass's, a resumed one included (a dry run: this invocation's). */
  readonly pass: MoveBodiesCounts;
}

/** A pass of a site of a million bodies at the free plan's 13 a run fits; past this, stop. */
const MAX_RUNS = 100_000;

type Run = (from: string | undefined) => Promise<MoveBodiesResult>;

async function pass(
  run: Run,
  o: { siteId: string; log: (line: string) => void },
): Promise<Omit<MoveBodiesCliResult, "where" | "siteId" | "dryRun">> {
  const counts: MoveBodiesCounts = { copied: 0, present: 0, missing: 0 };
  let from: string | undefined;
  for (let runs = 1; runs <= MAX_RUNS; runs++) {
    const r = await run(from);
    counts.copied += r.run.copied;
    counts.present += r.run.present;
    counts.missing += r.run.missing;
    if (!r.more) return { runs, counts, pass: r.dryRun ? counts : r.pass };
    from = r.cursor ?? undefined;
    if (runs % 50 === 0) o.log(`move-bodies ${o.siteId}: ${describeCounts(counts, r.dryRun)}…`);
  }
  throw new Error(
    `the pass did not finish in ${MAX_RUNS} runs; run \`cloudhal gc --move-bodies\` again`,
  );
}

async function remoteMove(o: MoveBodiesCliOptions, log: (line: string) => void) {
  const { cfg, adminUrl, token, fetch: f } = await deployment(o);
  const siteId = o.siteId ?? cfg.siteId;
  const dryRun = o.dryRun === true;
  const done = await pass(
    async (from) => {
      const res = await f(new URL("/api/admin/gc/move-bodies", adminUrl), {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ siteId, dryRun, ...(dryRun && from ? { from } : {}) }),
      });
      const text = await res.text();
      if (res.status === 404 && text.includes(siteId)) throw new Error(`site ${siteId} not found`);
      if (res.status === 404)
        throw new Error(
          "the deployment cannot move bodies yet (deploy this version with `cloudhal deploy` first)",
        );
      if (res.status !== 202)
        throw new Error(`the deployment answered ${res.status}: ${brief(text)}`);
      return JSON.parse(text) as MoveBodiesResult;
    },
    { siteId, log },
  );
  return { where: "remote" as const, siteId, dryRun, ...done };
}

async function localMove(o: MoveBodiesCliOptions, log: (line: string) => void) {
  const cfg = await readProjectConfig(o.projectDir);
  const siteId = o.siteId ?? cfg.siteId;
  const dryRun = o.dryRun === true;
  const local = await openLocalStore(path.join(o.projectDir, cfg.dataDir));
  try {
    const done = await pass(
      (from) =>
        moveBodies({
          sql: local.sql,
          blobs: local.blobs,
          siteId,
          budget: MOVE_BODIES_BUDGETS.paid,
          dryRun,
          ...(dryRun && from ? { from } : {}),
        }),
      { siteId, log },
    );
    return { where: "local" as const, siteId, dryRun, ...done };
  } finally {
    await local.close();
  }
}

export function moveBodiesCommand(options: MoveBodiesCliOptions): Promise<MoveBodiesCliResult> {
  const log = options.log ?? ((line: string) => console.log(line));
  return options.remote ? remoteMove(options, log) : localMove(options, log);
}

function describeCounts(c: MoveBodiesCounts, dryRun: boolean): string {
  return `${c.copied} ${dryRun ? "to copy" : "copied"}, ${c.present} already there, ${c.missing} missing`;
}

/** The finished pass, as `cloudhal gc --move-bodies` prints it. */
export function describeMoveBodies(r: MoveBodiesCliResult): string {
  const head = `${r.where}${r.dryRun ? " (dry run: nothing copied)" : ""}: move-bodies ${r.siteId}`;
  const resumed =
    !r.dryRun &&
    r.pass.copied + r.pass.present + r.pass.missing >
      r.counts.copied + r.counts.present + r.counts.missing
      ? ` (the pass, resumed: ${describeCounts(r.pass, false)})`
      : "";
  return `${head}: ${describeCounts(r.counts, r.dryRun)} in ${r.runs} run${r.runs === 1 ? "" : "s"}${resumed}`;
}
