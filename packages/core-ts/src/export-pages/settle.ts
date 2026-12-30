/**
 * The site's nodes as they all were at one instant (RFC-0063 §2, #979), read in pages while people
 * and agents go on editing.
 *
 * Every node is read once, then the refs of all nodes in passes. A pass that finds every node with
 * the hash it was read with proves the set: each was read before the pass began and is unchanged
 * after it, and revs only move forward, so that is what it was at the moment the pass began. A pass
 * that finds a difference reads those nodes again, and the next pass decides. The one write that
 * can bring an old rev back is an import, which starts the whole export again (`marks.ts`).
 * Worker-safe.
 */
import type { NodeRow } from "../sync-bundle.ts";
import { nodeCursor } from "./cursor.ts";
import { eachPage } from "./marks.ts";
import type { NodeRefRow, SitePages } from "./types.ts";

/** Passes over the refs before the export gives up on a site that never stands still. */
export const MAX_PASSES = 5;

export interface SettledNodes {
  /** By id, as `exportSite` orders them. */
  readonly nodes: NodeRow[];
  /** The instant, on the server's clock. */
  readonly at: string;
}

/** Reads the `count` nodes that follow `after` again, in as few pages as they fit. */
async function readRun(
  pages: SitePages,
  into: Map<string, NodeRow>,
  run: { after: string | undefined; count: number },
): Promise<void> {
  let { after } = run;
  // The site may be changing, so this counts requests and not rows: each brings one or more.
  for (let left = run.count; left > 0; ) {
    const page = await pages.nodes({ after, limit: left });
    for (const n of page.rows) into.set(n.id, n);
    if (page.next === null) return;
    after = page.next;
    left -= Math.max(1, page.rows.length);
  }
}

/** Reads again what `refs` holds and `nodes` does not, and drops what `refs` no longer holds. */
async function reconcile(
  pages: SitePages,
  nodes: Map<string, NodeRow>,
  refs: readonly NodeRefRow[],
): Promise<boolean> {
  const same = (r: NodeRefRow) => {
    const n = nodes.get(r.id);
    return n !== undefined && n.hash === r.hash && n.rev === r.rev && n.kind === r.kind;
  };
  const ids = new Set(refs.map((r) => r.id));
  let settled = true;
  for (const id of [...nodes.keys()])
    if (!ids.has(id)) {
      nodes.delete(id);
      settled = false;
    }
  for (let i = 0; i < refs.length; i++) {
    if (same(refs[i] as NodeRefRow)) continue;
    settled = false;
    let end = i + 1;
    while (end < refs.length && !same(refs[end] as NodeRefRow)) end++;
    const before = refs[i - 1];
    await readRun(pages, nodes, {
      after: before ? nodeCursor(before) : undefined,
      count: end - i,
    });
    i = end;
  }
  return settled;
}

export async function settledNodes(pages: SitePages): Promise<SettledNodes> {
  const nodes = new Map<string, NodeRow>();
  await eachPage(
    (q) => pages.nodes(q),
    (page) => {
      for (const n of page.rows) nodes.set(n.id, n);
    },
  );
  for (let pass = 1; pass <= MAX_PASSES; pass++) {
    const refs: NodeRefRow[] = [];
    let at: string | undefined;
    await eachPage(
      (q) => pages.refs(q),
      (page) => {
        at ??= page.at;
        refs.push(...page.rows);
      },
    );
    if (await reconcile(pages, nodes, refs))
      return {
        nodes: [...nodes.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
        at: at as string,
      };
  }
  throw new Error("the site is being edited; try again when the agents are idle");
}
