/**
 * Publish bookkeeping (#248): every publish rewrites the site node's live pointer, `rev` and
 * `updatedAt`. A site node that differs only there is no change a person approves or an agent
 * needs to explain, so both what a publish will change (`pendingChanges`) and a diff of two
 * snapshots (`diffSnapshots`) leave it out.
 */
import type { NodeRef, Site } from "@cloudhal/core-contracts";
import { canonicalJson } from "../hash.ts";
import type { SnapshotDiff } from "./types.ts";

/** The site node without the fields a publish rewrites. */
const settings = ({ publishedSnapshotId: _p, rev: _r, updatedAt: _u, ...rest }: Site) => rest;

/** Whether two versions of the site node differ only in publish bookkeeping. */
export const onlyBookkeeping = (before: Site, after: Site): boolean =>
  canonicalJson(settings(before)) === canonicalJson(settings(after));

/**
 * `diff` without its site-node change when that change is publish bookkeeping only. `before` and
 * `after` read the two versions of the site node the change names.
 */
export async function withoutBookkeeping(
  diff: SnapshotDiff,
  read: { before: (ref: NodeRef) => Promise<Site>; after: (ref: NodeRef) => Promise<Site> },
): Promise<SnapshotDiff> {
  const change = diff.changed.find((c) => c.after.kind === "site");
  if (!change) return diff;
  const [before, after] = await Promise.all([read.before(change.before), read.after(change.after)]);
  return onlyBookkeeping(before, after)
    ? { ...diff, changed: diff.changed.filter((c) => c !== change) }
    : diff;
}
