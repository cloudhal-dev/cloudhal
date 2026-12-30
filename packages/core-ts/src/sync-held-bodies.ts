/**
 * The node bodies an import's snapshots name and its bundle does not bring, because the target has
 * them. A bundle's own bodies are checked against their refs before they are written
 * (`bodiesToWrite`); these are checked here, so that every ref a new snapshot brings is the node
 * its body is (RFC-0063 phase 3, #980). Refusals name validated hashes only. Worker-safe.
 */
import type { NodeRef } from "@cloudhal/core-contracts";
import type { SqlDriver } from "@cloudhal/storage";
import { GcInProgressError } from "./errors.ts";
import { readNodeBody } from "./node-bodies.ts";
import type { SiteBundleV1, StoragePair } from "./sync-bundle.ts";
import { assertNodeBody } from "./sync-checks.ts";
import type { NamedBody } from "./sync-import-bundle.ts";

/** The refs of one query: about 80 KB of JSON. */
const REFS_PER_READ = 500;

/** The text of a body as JSON; the parser's own message can quote it, so it is never passed on. */
export function parseBody(hash: string, text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`blob ${hash} is not JSON`);
  }
}

/** The hashes of the `refs` that a snapshot of the target already recorded, as the same node. */
export async function recorded(
  sql: SqlDriver,
  siteId: string,
  refs: readonly NodeRef[],
): Promise<Set<string>> {
  const out = new Set<string>();
  for (let i = 0; i < refs.length; i += REFS_PER_READ) {
    const chunk = refs.slice(i, i + REFS_PER_READ).map((r) => [r.id, r.kind, r.rev, r.hash]);
    const rows = await sql.all<{ hash: string }>(
      `SELECT DISTINCT h.hash AS hash FROM json_each(?) AS r CROSS JOIN node_history AS h
WHERE h.site_id = ? AND h.node_id = json_extract(r.value, '$[0]') AND h.kind = json_extract(r.value, '$[1]')
  AND h.rev = json_extract(r.value, '$[2]') AND h.hash = json_extract(r.value, '$[3]')`,
      [JSON.stringify(chunk), siteId],
    );
    for (const { hash } of rows) out.add(hash);
  }
  return out;
}

async function assertStoredBody(
  to: StoragePair,
  siteId: string,
  [hash, named]: readonly [hash: string, named: NamedBody],
  missing: () => Error,
) {
  const data = await readNodeBody(to.blobs, siteId, hash);
  if (!data) throw missing();
  assertNodeBody(siteId, hash, parseBody(hash, new TextDecoder().decode(data)), named.refs);
}

/**
 * Every snapshot must be fully backed by blobs: the bundle's or the target's. One the target has
 * only under the old global key may be another site's, so it is read and has to be the node its
 * refs name, of this site, as if it were the bundle's. `held` are those under the site's own key.
 */
export async function assertSnapshotsBacked(
  to: StoragePair,
  bundle: SiteBundleV1,
  named: ReadonlyMap<string, NamedBody>,
  held: ReadonlySet<string>,
): Promise<void> {
  for (const [hash, body] of named)
    if (!Object.hasOwn(bundle.blobs, hash) && !held.has(hash))
      await assertStoredBody(
        to,
        bundle.siteId,
        [hash, body],
        () => new Error(`snapshot ${body.snapshot} references a missing blob ${hash}`),
      );
}

/**
 * The bodies `held` under the site's key are the nodes that the refs of the snapshots it writes
 * (`named`) say. Most of them the target's own history has as exactly that node; only the others are read,
 * one at a time, which is no more calls than writing them would be. One that is gone was swept
 * after the plan found it (409 `gc_in_progress`, as `gc/import-recheck.ts`): a rerun writes it.
 */
export async function assertHeldBodies(
  to: StoragePair,
  siteId: string,
  named: ReadonlyMap<string, NamedBody>,
  held: ReadonlySet<string>,
): Promise<void> {
  const mine = [...named].filter(([hash]) => held.has(hash));
  // `bodiesToWrite` has refused a held body with two different refs.
  const known = await recorded(
    to.sql,
    siteId,
    mine.map(([, body]) => body.refs[0] as NodeRef),
  );
  for (const [hash, body] of mine)
    if (!known.has(hash))
      await assertStoredBody(to, siteId, [hash, body], () => new GcInProgressError(siteId));
}
