/**
 * `cloudhal gc [--dry-run] [--site <id>] [--remote]` (RFC-0059 3a-C, #767): one full retention
 * pass over a site, now, instead of waiting for the `gc.sweep` job. Runs the sweep until the pass
 * is finished, on the project's SQLite and blob folder, or with `--remote` on the deployment
 * (`POST /api/admin/gc`, deployment token). The site is cloudhal.json's unless `--site` names
 * another. `--dry-run` runs every phase that is not `off` as `report`: it marks and re-checks, and
 * deletes nothing. The modes are `CLOUDHAL_GC`'s: the process environment's here, the deployment's
 * with `--remote`. Each step's counts are printed, and every skip with its reason, among them
 * `roots_over_budget` (the pack mark found more roots than its budget and deleted nothing).
 */
import path from "node:path";
import {
  describeGcModes,
  describeGcReport,
  GC_BUDGETS,
  type GcReport,
  parseGcModes,
  reportOnly,
  runGc,
} from "@cloudhal/core-ts";
import { openLocalStore } from "@cloudhal/core-ts/local";
import { readProjectConfig } from "../config.ts";
import { brief, deployment, type SyncOptions } from "./sync.ts";

export interface GcCliOptions extends SyncOptions {
  readonly remote?: boolean;
  readonly dryRun?: boolean;
  readonly siteId?: string;
  readonly log?: (line: string) => void;
}

export interface GcCliResult {
  readonly where: "local" | "remote";
  readonly siteId: string;
  readonly dryRun: boolean;
  /** Runs it took to finish the pass. */
  readonly runs: number;
  /** The finished pass's report; null when another sweep held the site's lease throughout. */
  readonly report: GcReport | null;
}

/** A pass is a few runs at most; past this something keeps it from finishing. */
const MAX_RUNS = 500;

interface RunAnswer {
  readonly siteId: string | null;
  readonly more: boolean;
  readonly busy?: boolean | undefined;
  readonly report: GcReport | null;
}

async function pass(
  run: () => Promise<RunAnswer>,
  o: { siteId: string; log: (line: string) => void },
): Promise<{ runs: number; report: GcReport | null }> {
  let report: GcReport | null = null;
  for (let runs = 1; runs <= MAX_RUNS; runs++) {
    const r = await run();
    if (r.siteId === null) throw new Error(`site ${o.siteId} not found`);
    if (r.busy) {
      o.log(`gc ${o.siteId}: another sweep holds the site's lease; try again in a few minutes`);
      return { runs, report };
    }
    report = r.report;
    if (!r.more) return { runs, report };
    if (report) o.log(describeGcReport(o.siteId, report, true));
  }
  throw new Error(`the pass did not finish in ${MAX_RUNS} runs; run \`cloudhal gc\` again`);
}

async function remoteGc(options: GcCliOptions, log: (line: string) => void): Promise<GcCliResult> {
  const { cfg, adminUrl, token, fetch: f } = await deployment(options);
  const siteId = options.siteId ?? cfg.siteId;
  const dryRun = options.dryRun === true;
  const done = await pass(
    async () => {
      const res = await f(new URL("/api/admin/gc", adminUrl), {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ siteId, dryRun }),
      });
      const text = await res.text();
      if (res.status === 404)
        throw new Error(
          "the deployment has no retention sweep yet (deploy this version with `cloudhal deploy` first)",
        );
      if (res.status !== 202)
        throw new Error(`the deployment answered ${res.status}: ${brief(text)}`);
      return JSON.parse(text) as RunAnswer;
    },
    { siteId, log },
  );
  return { where: "remote", siteId, dryRun, ...done };
}

async function localGc(options: GcCliOptions, log: (line: string) => void): Promise<GcCliResult> {
  const cfg = await readProjectConfig(options.projectDir);
  const siteId = options.siteId ?? cfg.siteId;
  const dryRun = options.dryRun === true;
  const modes = parseGcModes(process.env.CLOUDHAL_GC);
  log(`gc modes: ${describeGcModes(dryRun ? reportOnly(modes) : modes)}`);
  const local = await openLocalStore(path.join(options.projectDir, cfg.dataDir));
  try {
    const done = await pass(
      async () => {
        const r = await runGc({
          sql: local.sql,
          blobs: local.blobs,
          modes: dryRun ? reportOnly(modes) : modes,
          budget: GC_BUDGETS.paid,
          siteId,
        });
        return { siteId: r.siteId ?? null, more: r.more, busy: r.busy, report: r.report ?? null };
      },
      { siteId, log },
    );
    return { where: "local", siteId, dryRun, ...done };
  } finally {
    await local.close();
  }
}

export function gcCommand(options: GcCliOptions): Promise<GcCliResult> {
  const log = options.log ?? ((line: string) => console.log(line));
  return options.remote ? remoteGc(options, log) : localGc(options, log);
}

/** The finished pass, as `cloudhal gc` prints it. */
export function describeGc(r: GcCliResult): string {
  const head = `${r.where}${r.dryRun ? " (dry run: nothing deleted)" : ""}`;
  if (!r.report) return `${head}: no pass ran`;
  return `${head}: ${describeGcReport(r.siteId, r.report, false)}`;
}
