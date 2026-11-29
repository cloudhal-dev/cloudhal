/**
 * RFC-0042 §4 and §8 step 2 for site writes: the stage 3 settings are checked when they change
 * (`checkCollectionSettings`, and RFC-0045 step 8's `refuseListingFeatures` for what they add), and a list field `contentList` sections still filter or sort by
 * cannot be unlisted, dropped or retyped, nor can a select option they compare with be dropped
 * (`list_field_in_use`, naming the pages). The refusal counts with one query per change, and a
 * guard on the site CAS keeps "no section uses it" true (rule 4).
 */
import type { FieldDefinition, Site } from "@cloudhal/core-contracts";
import { EXPIRY_GATES_VERSION } from "../availability.ts";
import { InvariantError } from "../errors.ts";
import { isBeingRemoved } from "../fields/migration.ts";
import { sameJson } from "../fields/types.ts";
import { and, type Cond } from "../node-sql.ts";
import { listingFeatureUses, refuseListingFeatures } from "../references/listing-gate.ts";
import { checkCollectionSettings } from "./collection-settings.ts";
import type { StoreContext } from "./context.ts";
import { fieldSectionUse } from "./section-hops.ts";
import { noSectionUse, pagesUsing, sectionHopUse } from "./section-uses.ts";

export interface SiteListingsPlan {
  readonly guard: Cond | undefined;
  diagnose(): Promise<void>;
}

/** A list field that stops being usable as it was, and how sections may still use it. */
export interface ListFieldChange {
  readonly collection: string;
  readonly key: string;
  /** What happened, for the message. */
  readonly why: string;
  /** Only conditions comparing with these values break (dropped select options). */
  readonly values?: readonly string[];
  /** Only one-hop conditions through the field break (a reference naming other collections). */
  readonly hopsOnly?: true;
}

const liveDef = (site: Site, collection: string, key: string): FieldDefinition | undefined =>
  site.collections?.[collection]?.fields?.find((d) => d.key === key && !isBeingRemoved(d));

/** How one stored list field changes in `next`; undefined when sections keep working. */
function changeOf(stored: Site, next: Site, collection: string, key: string) {
  const before = liveDef(stored, collection, key);
  if (!before) return undefined;
  const settings = next.collections?.[collection];
  if (!settings) return { collection, key, why: `${collection} is no longer declared` };
  const after = liveDef(next, collection, key);
  if (!after) return { collection, key, why: `${key} is no longer a field of ${collection}` };
  if (!settings.listFields?.includes(key))
    return { collection, key, why: `${key} is no longer a list field of ${collection}` };
  if (after.type !== before.type)
    return { collection, key, why: `${key} would change from ${before.type} to ${after.type}` };
  // RFC-0045 step 8c: a section's `venue.city` reads the reference's one target collection.
  if (
    before.type === "reference" &&
    after.type === "reference" &&
    !sameJson(before.collections, after.collections)
  )
    return { collection, key, why: `${key} would name other collections`, hopsOnly: true as const };
  if (before.type !== "select" || after.type !== "select") return undefined;
  const kept = new Set(after.options.map((o) => o.value));
  const values = before.options.map((o) => o.value).filter((v) => !kept.has(v));
  return values.length
    ? { collection, key, why: `${key} would lose ${values.join(", ")}`, values }
    : undefined;
}

/** Every stored list field `next` unlists, drops or retypes (and every dropped option). */
export function listFieldChanges(stored: Site, next: Site): ListFieldChange[] {
  const out: ListFieldChange[] = [];
  for (const [collection, settings] of Object.entries(stored.collections ?? {}))
    for (const key of settings?.listFields ?? []) {
      const change = changeOf(stored, next, collection, key);
      if (change) out.push(change);
    }
  return out;
}

/** The sections a change reaches, one-hop conditions included (RFC-0045 step 8c). */
const useOf = (site: Site, c: ListFieldChange) =>
  c.hopsOnly
    ? sectionHopUse(site.id, c.collection, c.key)
    : fieldSectionUse(site, c.collection, c.key, c.values);

/** Throws `list_field_in_use` naming the pages whose sections still use a changed list field. */
export async function refuseListFieldUses(
  ctx: Pick<StoreContext, "sql">,
  site: Site,
  changes: readonly ListFieldChange[],
): Promise<void> {
  const issues: { path: string; code: string; message: string }[] = [];
  const pages = new Map<string, { id: string; path: string; locale: string }>();
  for (const c of changes) {
    const using = await pagesUsing(ctx.sql, useOf(site, c));
    if (using.length === 0) continue;
    for (const p of using) pages.set(p.id, { id: p.id, path: p.path, locale: p.locale });
    issues.push({
      path: `collections/${c.collection}/listFields`,
      code: "list_field_in_use",
      message: `${c.why}, but contentList sections on ${using.map((p) => p.path).join(", ")} filter or sort by it; change those sections first`,
    });
  }
  if (issues.length === 0) return;
  throw new InvariantError("list_field_in_use", issues.map((i) => i.message).join("; "), {
    issues,
    pages: [...pages.values()],
  });
}

/** The collections whose `expiry` `next` sets or changes (removing one is always allowed). */
export function changedExpiries(stored: Site | undefined, next: Site): string[] {
  return Object.entries(next.collections ?? {})
    .filter(([key, s]) => s?.expiry && !sameJson(s.expiry, stored?.collections?.[key]?.expiry))
    .map(([key]) => key);
}

/**
 * RFC-0042 §3.6: an older site Worker ignores `expiry` and would keep showing expired entries, so a
 * write that sets or changes one is refused (`gates_unsupported`) until the site's renderer
 * reports derived gates (`gates: 2`).
 */
export async function checkExpiryGates(
  ctx: Pick<StoreContext, "graph">,
  stored: Site | undefined,
  next: Site,
): Promise<void> {
  const changed = changedExpiries(stored, next);
  if (changed.length === 0) return;
  if (await ctx.graph.gatesEnforced(next.id, EXPIRY_GATES_VERSION)) return;
  throw new InvariantError(
    "gates_unsupported",
    "this site's renderer has not confirmed it enforces derived gates (collection expiry); deploy the current site Worker first",
    { siteId: next.id, collections: changed },
  );
}

/**
 * Checks `next`'s stage 3 settings (when they change) and refuses list-field changes that
 * sections still depend on; returns the CAS guard, undefined when nothing needs one.
 */
export async function planListings(
  ctx: StoreContext,
  stored: Site | undefined,
  next: Site,
): Promise<SiteListingsPlan | undefined> {
  if (stored && sameJson(stored.collections, next.collections)) return undefined;
  checkCollectionSettings(next, undefined, stored);
  await checkExpiryGates(ctx, stored, next);
  // RFC-0045 "Amended in 8": a newly listed reference needs a step-8 renderer.
  await refuseListingFeatures(next.id, listingFeatureUses(next, stored), ctx.graph.fieldTypes);
  if (!stored) return undefined;
  const changes = listFieldChanges(stored, next);
  if (changes.length === 0) return undefined;
  // Sections were checked against the stored definitions: their hop uses are read from them.
  await refuseListFieldUses(ctx, stored, changes);
  return {
    guard: and(...changes.map((c) => noSectionUse(useOf(stored, c)))),
    diagnose: () => refuseListFieldUses(ctx, stored, changes),
  };
}
