/**
 * Tree records and node bodies by hash (RFC-0063 §2, #979): one page of `sitePages.objects`.
 *
 * **Whose body.** A record is read by `(site_id, hash)` and a body under the site's own key. Bodies
 * from before 0.18 are only under the global key `nodes/<hash>.json`, which every site shares, so
 * one found there is given out only when it is a node of this site. Any other answers as a body
 * that is nowhere: knowing the hash of another site's page tells nothing, not even that it exists.
 * Worker-safe.
 */
import { globalBodyKey, nodeBodyKey } from "../node-bodies.ts";
import type { StoragePair } from "../sync-bundle.ts";
import { type ObjectHashes, type ObjectRow, type PageLimits, PageQueryError } from "./types.ts";

const HASH = /^[0-9a-f]{64}$/;
/** Bodies read at once: a Worker holds six connections open, and this many beyond the page. */
const AT_ONCE = 6;
/** What a row adds to its body in the answer. */
const ROW_BYTES = 100;

/** Whether a body under the global key is a node of the site (`NODE_SPEC`'s `siteId`). */
function belongsTo(siteId: string, text: string): boolean {
  try {
    const node = JSON.parse(text) as { id?: unknown; siteId?: unknown } | null;
    // A site names itself by its id; every other node names its site.
    return node?.siteId === undefined ? node?.id === siteId : node.siteId === siteId;
  } catch {
    return false;
  }
}

const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

async function readBody(
  from: StoragePair,
  siteId: string,
  hash: string,
): Promise<{ text: string; bytes: number } | undefined> {
  const own = await from.blobs.get(nodeBodyKey(siteId, hash));
  if (own) return { text: decode(own), bytes: own.byteLength };
  const shared = await from.blobs.get(globalBodyKey(hash));
  if (!shared) return undefined;
  const text = decode(shared);
  return belongsTo(siteId, text) ? { text, bytes: shared.byteLength } : undefined;
}

function hashesOf(value: unknown, what: string): string[] {
  if (!Array.isArray(value) || !value.every((h) => typeof h === "string" && HASH.test(h)))
    throw new PageQueryError(`${what} must be a list of SHA-256 hashes (64 lower-case hex)`);
  return [...new Set(value as string[])];
}

export interface FoundObjects {
  readonly buckets: ObjectRow[];
  readonly bodies: ObjectRow[];
  readonly missing: { buckets: string[]; bodies: string[] };
}

/** The objects of `want`, in its order and records first, until the page is full. */
export async function readObjects(
  from: StoragePair,
  siteId: string,
  want: ObjectHashes,
  limits: PageLimits,
): Promise<FoundObjects> {
  const wanted = {
    buckets: hashesOf(want.buckets, "buckets"),
    bodies: hashesOf(want.bodies, "bodies"),
  };
  if (wanted.buckets.length + wanted.bodies.length > limits.rows)
    throw new PageQueryError(`ask for at most ${limits.rows} objects at a time`);
  const out: FoundObjects = { buckets: [], bodies: [], missing: { buckets: [], bodies: [] } };
  let used = 0;
  let full = false;
  /** Counts a row in, or says the page is full. The first row always fits. */
  const fits = (bytes: number) => {
    if (used > 0 && used + bytes + ROW_BYTES > limits.bytes) full = true;
    else used += bytes + ROW_BYTES;
    return !full;
  };

  if (wanted.buckets.length > 0) {
    const sizes = new Map(
      (
        await from.sql.all<{ hash: string; size: number }>(
          "SELECT hash, octet_length(body) AS size FROM snapshot_buckets WHERE site_id = ? AND hash IN (SELECT value FROM json_each(?))",
          [siteId, JSON.stringify(wanted.buckets)],
        )
      ).map((r) => [r.hash, r.size]),
    );
    const take: string[] = [];
    for (const hash of wanted.buckets) {
      const size = sizes.get(hash);
      if (size === undefined) out.missing.buckets.push(hash);
      else if (!full && fits(size)) take.push(hash);
    }
    if (take.length > 0)
      out.buckets.push(
        ...(await from.sql.all<ObjectRow & Record<string, unknown>>(
          "SELECT hash, body FROM snapshot_buckets WHERE site_id = ? AND hash IN (SELECT value FROM json_each(?))",
          [siteId, JSON.stringify(take)],
        )),
      );
  }

  for (let i = 0; i < wanted.bodies.length && !full; i += AT_ONCE) {
    const chunk = wanted.bodies.slice(i, i + AT_ONCE);
    const found = await Promise.all(chunk.map((hash) => readBody(from, siteId, hash)));
    for (const [j, hash] of chunk.entries()) {
      const body = found[j];
      if (!body) out.missing.bodies.push(hash);
      else if (!full && fits(body.bytes)) out.bodies.push({ hash, body: body.text });
    }
  }
  return out;
}
