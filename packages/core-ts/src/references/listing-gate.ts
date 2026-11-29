/**
 * RFC-0045 "Amended in 8": the one gate for rollout step 8. A site Worker below
 * `REFERENCE_LISTINGS_VERSION` reads a `contentList` condition on a reference as invalid and
 * renders an empty listing without a word, and skips a structured-data source it does not know.
 * So every use of step 8 is refused (`reference_listings_unsupported`) unless the writer's
 * capability says the site's renderer reads that version:
 *
 * - a reference field in a collection's `listFields` (`listingFeatureUses`);
 * - a `ReferenceValueSource` in a collection's structured-data preset (step 8b; same function);
 * - a `contentList` section whose `where` or `orderBy` names a reference field, or a field
 *   through one (`venue.city`, step 8c) (`sectionFeatureUses`).
 *
 * Interactive writes refuse only what they add (`stored` given): a use the stored site or page
 * already had stays, as `expiry` does (`changedExpiries`). Bundles (import, push, pull, restore)
 * have no `stored`, so every use counts, as `assertGates` counts every `expiry`. A bundle's pages
 * need no check: a condition on a field the site does not list renders nothing on any renderer, and
 * the site's list fields are checked. Pure apart from `refuseListingFeatures`.
 */
import type { FieldCondition, FieldDefinition } from "@cloudhal/core-contracts";
import { InvariantError } from "../errors.ts";
import { isBeingRemoved } from "../fields/migration.ts";
import { isListableType, splitHop } from "../fields/query.ts";
import { type SiteFields, sameJson } from "../fields/types.ts";
import {
  type FieldTypeSupport,
  REFERENCE_LISTINGS_VERSION,
  referenceTypesSupported,
} from "./definitions.ts";

/** One use of a step-8 feature, at a slash path (`collections/events/listFields/1`). */
export interface ListingFeatureUse {
  path: string;
  code: "reference_listings_unsupported";
  message: string;
}

const use = (path: string, message: string): ListingFeatureUse => ({
  path,
  code: "reference_listings_unsupported",
  message,
});

const liveDef = (site: SiteFields | undefined, collection: string, key: string) =>
  site?.collections?.[collection]?.fields?.find((d) => d.key === key && !isBeingRemoved(d));

/** True when `site` lists `key` in `collection` as a reference field. */
function listsReference(site: SiteFields | undefined, collection: string, key: string): boolean {
  const settings = site?.collections?.[collection];
  return (
    settings?.listFields?.includes(key) === true &&
    liveDef(site, collection, key)?.type === "reference"
  );
}

/**
 * The step-8 uses of `site`'s collection settings that `stored` does not have: reference list
 * fields (a key listed as a reference before, under the same key, is not new). Every use when
 * `stored` is undefined (a new site, a bundle).
 */
export function listingFeatureUses(site: SiteFields, stored?: SiteFields): ListingFeatureUse[] {
  const out: ListingFeatureUse[] = [...referenceSourceUses(site, stored)];
  for (const [collection, settings] of Object.entries(site.collections ?? {}))
    (settings?.listFields ?? []).forEach((key, i) => {
      if (!listsReference(site, collection, key)) return;
      if (stored && listsReference(stored, collection, key)) return;
      out.push(
        use(
          `collections/${collection}/listFields/${i}`,
          `${key} is a reference field: listings by reference need the current site Worker`,
        ),
      );
    });
  return out;
}

/**
 * Step 8b: the `ReferenceValueSource`s of `site`'s presets that `stored` does not have at the same
 * path, exactly (a source that changes counts as new).
 */
function referenceSourceUses(
  site: SiteFields,
  stored: SiteFields | undefined,
): ListingFeatureUse[] {
  const out: ListingFeatureUse[] = [];
  for (const [collection, settings] of Object.entries(site.collections ?? {}))
    for (const [path, source] of Object.entries(settings?.structuredData?.properties ?? {})) {
      if (source?.kind !== "reference") continue;
      const before = stored?.collections?.[collection]?.structuredData?.properties[path];
      if (stored && before && sameJson(before, source)) continue;
      out.push(
        use(
          `collections/${collection}/structuredData/properties/${path}`,
          `structured data from the reference ${source.field} needs the current site Worker`,
        ),
      );
    }
  return out;
}

/** What a step-8 condition reads of a section (`contentList` sections only). */
export interface ListingQuery {
  readonly collection: string;
  readonly where?: readonly FieldCondition[] | undefined;
  readonly orderBy?: { readonly field: string } | undefined;
}

const isReference = (def: FieldDefinition | undefined) => def?.type === "reference";

/**
 * The step-8 uses of one section's query against `site`: conditions and an order naming a
 * reference field of its collection, at paths below `at` (`sections/2`).
 */
export function sectionFeatureUses(
  site: SiteFields,
  query: ListingQuery,
  at: string,
): ListingFeatureUse[] {
  const out: ListingFeatureUse[] = [];
  // A one-hop condition (`venue.city`, step 8c) is a use of its reference.
  const defOf = (key: unknown) =>
    typeof key === "string"
      ? liveDef(site, query.collection, splitHop(key)?.[0] ?? key)
      : undefined;
  (query.where ?? []).forEach((c, i) => {
    if (isReference(defOf(c?.field)))
      out.push(
        use(
          `${at}/where/${i}/field`,
          `${c.field} is a reference field: conditions on references need the current site Worker`,
        ),
      );
  });
  if (query.orderBy && isReference(defOf(query.orderBy.field)))
    out.push(
      use(
        `${at}/orderBy/field`,
        `${query.orderBy.field} is a reference field: listings by reference need the current site Worker`,
      ),
    );
  return out;
}

/**
 * Throws `reference_listings_unsupported` (every use in `details.issues`) unless `support` says
 * the renderer serving `siteId` reads `REFERENCE_LISTINGS_VERSION`; without uses, nothing is
 * asked. An absent capability refuses, as for the types.
 */
export async function refuseListingFeatures(
  siteId: string,
  uses: readonly ListingFeatureUse[],
  support: FieldTypeSupport | undefined,
): Promise<void> {
  if (uses.length === 0) return;
  if (await referenceTypesSupported(siteId, support, REFERENCE_LISTINGS_VERSION)) return;
  const shown = uses
    .slice(0, 5)
    .map((u) => `${u.path}: ${u.message}`)
    .join("; ");
  const more = uses.length > 5 ? ` (and ${uses.length - 5} more)` : "";
  throw new InvariantError(
    "reference_listings_unsupported",
    `${shown}${more}; deploy this release's site Worker first (cloudhal deploy), then try again`,
    { siteId, issues: uses.slice(0, 50), total: uses.length },
  );
}

/** A listed field no query can use. */
export interface UnusableListField {
  readonly collection: string;
  readonly key: string;
  readonly type: "reference" | "repeater";
}

/**
 * The list fields of `site` that no listing can filter or sort by, for reports (`cloudhal import
 * --dry-run`, Studio's collection screen): a field whose type takes no operator. A repeater never
 * does; a site that listed one before step 8 keeps it, unusable, until someone removes it (its rows
 * hold only "has a value", which no operator reads). Writes refuse to list one anew.
 */
export function unusableListFields(site: SiteFields): UnusableListField[] {
  const out: UnusableListField[] = [];
  for (const [collection, settings] of Object.entries(site.collections ?? {}))
    for (const key of settings?.listFields ?? []) {
      const type = liveDef(site, collection, key)?.type;
      if ((type === "reference" || type === "repeater") && !isListableType(type))
        out.push({ collection, key, type });
    }
  return out;
}
