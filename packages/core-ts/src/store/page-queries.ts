/**
 * RFC-0042 §4 for page writes: a `contentList` section's `where`/`orderBy` must run against its
 * collection's list fields (`checkFieldQuery`), or the write is refused as `invalid_query` with
 * every problem at its slash path (`sections/2/where/0/value`). Only sections whose query changed
 * are checked, so a page stays editable after a definition change elsewhere; the caller guards its
 * CAS on the site it checked against (rule 4).
 */
import type { Page, Section, Site } from "@cloudhal/core-contracts";
import type { SqlDriver } from "@cloudhal/storage";
import { InvariantError } from "../errors.ts";
import {
  checkFieldQuery,
  type FieldQueryIssue,
  fieldDefinitions,
  siteCollections,
} from "../fields/index.ts";
import { sameJson } from "../fields/types.ts";
import { type ListingFeatureUse, sectionFeatureUses } from "../references/listing-gate.ts";
import { canonicalWhere } from "../references/query-ids.ts";

type ListSection = Extract<Section, { kind: "contentList" }>;

const queryOf = (s: ListSection) => ({
  collection: s.collection,
  where: s.where,
  orderBy: s.orderBy,
});

/** True when the section filters or sorts by a field, and did not do so the same way before. */
function changed(section: ListSection, before: Section | undefined): boolean {
  if (section.where === undefined && section.orderBy === undefined) return false;
  if (before?.kind !== "contentList") return true;
  return !sameJson(queryOf(section), queryOf(before));
}

/**
 * RFC-0045 step 8a: `page` with each `contentList` section's reference conditions naming group
 * ids (a member's id reads as its group's, `canonicalWhere`); the same page when none change.
 */
export async function canonicalPageQueries(sql: SqlDriver, site: Site, page: Page): Promise<Page> {
  let changed = false;
  const sections: Section[] = [];
  for (const section of page.sections) {
    if (section.kind !== "contentList" || !section.where?.length) {
      sections.push(section);
      continue;
    }
    const where = await canonicalWhere(sql, site, section.collection, section.where);
    if (where === section.where) sections.push(section);
    else {
      changed = true;
      sections.push({ ...section, where: where as NonNullable<ListSection["where"]> });
    }
  }
  return changed ? { ...page, sections } : page;
}

/** The changed `contentList` sections of `page`, with their index. */
function changedSections(page: Page, stored: Page | undefined): [ListSection, number][] {
  const before = new Map((stored?.sections ?? []).map((s) => [s.id, s]));
  const out: [ListSection, number][] = [];
  page.sections.forEach((section, i) => {
    if (section.kind === "contentList" && changed(section, before.get(section.id)))
      out.push([section, i]);
  });
  return out;
}

/**
 * RFC-0045 "Amended in 8": the step-8 uses (conditions or an order on a reference field) of the
 * changed `contentList` sections, for `refuseListingFeatures`. Run before `checkPageQueries`, so
 * an older site Worker's site gets the deploy refusal, not a query one.
 */
export function pageFeatureUses(site: Site, page: Page, stored?: Page): ListingFeatureUse[] {
  return changedSections(page, stored).flatMap(([section, i]) =>
    sectionFeatureUses(site, section, `sections/${i}`),
  );
}

/**
 * Throws `invalid_query` when a changed `contentList` section's field query does not check against
 * `site`; true when the page has such a section (the write then guards on the site's hash).
 */
export function checkPageQueries(site: Site, page: Page, stored?: Page): boolean {
  const issues: FieldQueryIssue[] = [];
  let checked = false;
  for (const [section, i] of changedSections(page, stored)) {
    checked = true;
    const defs = fieldDefinitions(site, section.collection);
    const listFields = site.collections?.[section.collection]?.listFields;
    for (const issue of checkFieldQuery(defs, listFields, section, siteCollections(site)))
      issues.push({ ...issue, path: `sections/${i}/${issue.path}` });
  }
  if (issues.length > 0) {
    const shown = issues
      .slice(0, 5)
      .map((i) => `${i.path}: ${i.message}`)
      .join("; ");
    throw new InvariantError("invalid_query", shown, { issues });
  }
  return checked;
}
