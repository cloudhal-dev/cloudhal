/**
 * The target's site node during an import in pages (RFC-0063 §3–§4, #986): what may change on it
 * while the import runs, and what its field definitions mean for the entries staged. Pure but for
 * hashing; the CLI uses the same functions to decide what to send. Worker-safe.
 */
import type { Site } from "@cloudhal/core-contracts";
import { canonicalJson, sha256Hex } from "../hash.ts";
import type { NodeRow } from "../sync-bundle.ts";
import { stableJson } from "../sync-published.ts";

export type SiteRow = Pick<NodeRow, "hash" | "body">;

/**
 * What the site node says besides what an import never takes from the source anyway: the publish
 * pointer and `history` (`keepTargetSettings`). A publish while the import runs changes only
 * these, so the import goes on over it; any other edit it refuses (`site_changed`).
 */
export async function siteContent(body: string): Promise<string> {
  const { publishedSnapshotId: _, history: __, ...site } = JSON.parse(body) as Site;
  return sha256Hex(stableJson(site));
}

export const siteState = async (row: SiteRow) => ({
  hash: row.hash,
  content: await siteContent(row.body),
});

type Definitions = Pick<Site, "collections"> | undefined;

/** A site's field definitions by collection, canonical: what the references of an entry follow. */
function fieldsOf(site: Definitions): Map<string, string> {
  return new Map(
    Object.entries(site?.collections ?? {}).flatMap(([key, settings]) =>
      settings?.fields?.length ? [[key, canonicalJson(settings.fields)] as const] : [],
    ),
  );
}

export const definitionsKey = (site: Definitions): Promise<string> =>
  sha256Hex(JSON.stringify([...fieldsOf(site)].sort(([a], [b]) => (a < b ? -1 : 1))));

/**
 * Collections whose field definitions differ: which assets and entries their entries refer to is
 * read with the definitions, so an import that changes them stages every entry of theirs.
 */
export function redefinedCollections(from: Definitions, to: Definitions): string[] {
  const [a, b] = [fieldsOf(from), fieldsOf(to)];
  return [...new Set([...a.keys(), ...b.keys()])].filter((c) => a.get(c) !== b.get(c)).sort();
}
