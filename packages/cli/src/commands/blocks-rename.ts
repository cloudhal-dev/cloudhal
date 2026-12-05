/**
 * `cloudhal blocks rename <from> <to> [--dry-run] [--remote] [--admin-url <url>]` (RFC-0051 §2):
 * a theme block's name moved in stored content — component sections, page surfaces, directives and
 * ```surface fences in bodies, sections, field values and props, the footer region
 * (`@cloudhal/core-ts` `renameBlockType`). On the local site, or with `--remote` on the deployment
 * (deployment token, `POST /api/admin/sites/:siteId/blocks/rename`).
 *
 * Drafts only, never a publish, and one snapshot after the last write. `<to>` must be a block type
 * the theme declares (locally `src/blocks.ts`; remotely the deployed theme, so deploy the renamed
 * type first); built-in, primitive and `ch-` names are refused on either side. A call that runs
 * out of budget answers `done: false` and is repeated while it makes progress. `--dry-run` prints
 * the counts and writes nothing.
 */
import path from "node:path";
import { type BlockRenameCounts, type BlockRenameResult, renameBlockType } from "@cloudhal/core-ts";
import { openLocalStore } from "@cloudhal/core-ts/local";
import { loadBlockRegistry } from "../blocks.ts";
import { type CliCommand, remoteFlags, subcommands } from "../cli/types.ts";
import { readProjectConfig } from "../config.ts";
import { brief, deployment } from "./sync.ts";

const CLI_ACTOR = { kind: "human", id: "user_localcli0001", name: "cloudhal CLI" } as const;

export const BLOCKS_USAGE =
  "usage: cloudhal blocks rename <from> <to> [--dry-run] [--remote] [--admin-url <url>]";

export interface BlocksRenameOptions {
  readonly projectDir: string;
  readonly from: string;
  readonly to: string;
  readonly dryRun?: boolean;
  readonly remote?: boolean;
  readonly adminUrl?: string;
  readonly fetch?: typeof fetch;
}

/** One call of the rename: the first, or a continuation after `done: false`. */
type Call = (continued: boolean) => Promise<BlockRenameResult>;

const sum = (a: BlockRenameCounts, b: BlockRenameCounts): BlockRenameCounts => ({
  sections: a.sections + b.sections,
  surfaceComponents: a.surfaceComponents + b.surfaceComponents,
  directives: a.directives + b.directives,
  fenceComponents: a.fenceComponents + b.fenceComponents,
});

/** Calls until done, or until a call makes no progress; counts summed, the last call's lists. */
async function untilDone(call: Call): Promise<BlockRenameResult> {
  let total = await call(false);
  while (!total.done && total.written > 0 && !total.dryRun) {
    const next = await call(true);
    total = {
      ...next,
      counts: sum(total.counts, next.counts),
      nodes: {
        pages: total.nodes.pages + next.nodes.pages,
        entries: total.nodes.entries + next.nodes.entries,
        site: total.nodes.site + next.nodes.site,
      },
      written: total.written + next.written,
    };
  }
  return total;
}

async function local(options: BlocksRenameOptions): Promise<BlockRenameResult> {
  const cfg = await readProjectConfig(options.projectDir);
  // Not strict: the theme may still declare the old `ch-` name while its content moves.
  const blocks = await loadBlockRegistry(options.projectDir);
  const store = await openLocalStore(path.join(options.projectDir, cfg.dataDir), { blocks });
  try {
    return await untilDone((continued) =>
      renameBlockType(store.store, cfg.siteId, {
        from: options.from,
        to: options.to,
        actor: CLI_ACTOR,
        dryRun: options.dryRun === true,
        continued,
      }),
    );
  } finally {
    await store.close();
  }
}

/** The deployment's refusal message, else a short form of its answer. */
function refusalOf(status: number, text: string): string {
  try {
    const body = JSON.parse(text) as { error?: unknown; message?: unknown };
    if (typeof body.message === "string")
      return `the deployment refused (${status}${typeof body.error === "string" ? ` ${body.error}` : ""}): ${body.message}`;
  } catch {
    // not JSON
  }
  return `the deployment answered ${status}: ${brief(text)}`;
}

async function remote(options: BlocksRenameOptions): Promise<BlockRenameResult> {
  const { cfg, adminUrl, token, fetch: f } = await deployment(options);
  const url = new URL(`/api/admin/sites/${cfg.siteId}/blocks/rename`, adminUrl);
  return untilDone(async (continued) => {
    const res = await f(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        from: options.from,
        to: options.to,
        dryRun: options.dryRun === true,
        continued,
      }),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(refusalOf(res.status, text));
    return JSON.parse(text) as BlockRenameResult;
  });
}

/** Runs the rename on the local site or, with `remote`, on the deployment. */
export function blocksRename(options: BlocksRenameOptions): Promise<BlockRenameResult> {
  return options.remote ? remote(options) : local(options);
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Terminal lines for a result. */
export function describeBlocksRename(r: BlockRenameResult): string[] {
  const head = `blocks rename ${r.from} → ${r.to}`;
  const { pages, entries, site } = r.nodes;
  const lines: string[] = [];
  if (pages + entries + site === 0)
    lines.push(
      `${head}: nothing ${r.dryRun ? "to rename" : "renamed"}; no stored draft uses ${r.from} where the rename reaches`,
    );
  else {
    const where = [
      ...(pages ? [plural(pages, "page")] : []),
      ...(entries ? [plural(entries, "entry", "entries")] : []),
      ...(site ? ["the site (footer region)"] : []),
    ].join(", ");
    const c = r.counts;
    lines.push(
      `${head}: ${r.dryRun ? "would rename" : "renamed"} in ${where}: ${plural(c.sections, "component section")}, ${plural(c.surfaceComponents, "surface component")}, ${plural(c.directives, "directive")}, ${plural(c.fenceComponents, "surface fence component")}`,
    );
  }
  for (const s of r.skipped) lines.push(`  skipped ${s.nodeId}: ${s.reason}`);
  for (const l of r.leftovers)
    lines.push(
      `  left as written in ${l.nodeId}: ${plural(l.count, "line")} behind a quote or list marker may still use ${r.from}; edit by hand`,
    );
  if (r.dryRun) return [...lines, "dry run: nothing written"];
  if (!r.done) lines.push("not finished: run the same command again");
  if (r.skipped.length > 0)
    lines.push("skipped nodes changed meanwhile or were refused: fix them and run it again");
  if (r.snapshotId)
    lines.push(
      `snapshot ${r.snapshotId}; nothing is live yet: review the snapshot diff and publish`,
    );
  return lines;
}

const renameCommand: CliCommand = async (rest, values, { projectDir }) => {
  const [from, to] = rest;
  if (!from || !to || rest.length !== 2) throw new Error(BLOCKS_USAGE);
  const r = await blocksRename({
    projectDir,
    from,
    to,
    ...(values["dry-run"] ? { dryRun: true } : {}),
    ...remoteFlags(values),
  });
  for (const line of describeBlocksRename(r)) console.log(line);
  if (r.dryRun) return 0;
  return r.done && r.skipped.length === 0 && r.leftovers.length === 0 ? 0 : 1;
};

/** `cloudhal blocks …`. */
export const blocksCommand: CliCommand = subcommands({ rename: renameCommand }, BLOCKS_USAGE);
