/**
 * RFC-0051 §3 "Push and import": push, pull, `cloudhal import`, `--revert` and snapshot restore
 * write rows directly, not through the writers, so the catalog rules for them live here, beside
 * `assertFieldTypes` and `assertSnapshotFieldTypes`:
 *
 * - `assertCatalog` (from `checkBundle`) reads the bundle's working site, pages and entries;
 * - `assertSnapshotCatalog` the page, entry and site bodies `bodiesToWrite` writes (any of them
 *   can go live by a publish or rollback).
 *
 * Every name is judged against the target's catalog (`siteCatalogOf`, asked with the names): an
 * entry the target's renderer does not draw yet (a built-in newer than its catalog, a primitive
 * its manifest lacks) refuses the bundle with 409 `catalog_unsupported`; a name no registry of the
 * target knows (another theme's block) is kept and reported (`ImportPlan.unknownBlocks`). Without
 * a target catalog the site counts as catalog 1.0 with the built-ins. Worker-safe.
 */
import type { ContentEntry, Page, Section, Site } from "@cloudhal/core-contracts";
import { createBlockRegistry } from "./blocks.ts";
import { InvariantError } from "./errors.ts";
import { markdownUses } from "./store/catalog-check.ts";
import { type CatalogHolder, siteCatalogOf } from "./surfaces/catalog/support.ts";
import { type CatalogUse, migratedSections, sectionUses } from "./surfaces/catalog/uses.ts";
import { judgeUses } from "./surfaces/catalog/verdict.ts";
import type { SiteBundle } from "./sync-bundle.ts";

/** At most this many refused uses are listed in a refusal's details. */
const MAX_ISSUES = 20;

/** Every name one node body uses, each counted as written (the bundle writes it), under `base`. */
function bodyUses(kind: string, body: unknown, base: string): CatalogUse[] {
  const sectionsUses = (sections: readonly Section[], at: (i: number) => string) => {
    const next = migratedSections(sections);
    const out = sectionUses(next, undefined, at).uses;
    next.forEach((s, i) => {
      if (s.kind === "richText" && s.format === "markdown")
        out.push(...markdownUses(s.body, undefined, `${at(i)}/body`));
    });
    return out;
  };
  if (kind === "page") {
    const sections = (body as Partial<Page>).sections;
    return Array.isArray(sections) ? sectionsUses(sections, (i) => `${base}/sections/${i}`) : [];
  }
  if (kind === "contentEntry") {
    const b = (body as Partial<ContentEntry>).body;
    return b?.format === "markdown" && typeof b.value === "string"
      ? markdownUses(b.value, undefined, `${base}/body/value`)
      : [];
  }
  if (kind === "site") {
    const region = (body as Partial<Site>).chrome?.footer?.region;
    return region ? sectionsUses([region], () => `${base}/chrome/footer/region`) : [];
  }
  return [];
}

/** The judged uses: refuses what the target cannot draw, returns the unknown names (sorted). */
async function judge(
  siteId: string,
  uses: readonly CatalogUse[],
  target: CatalogHolder | undefined,
): Promise<string[]> {
  if (uses.length === 0) return [];
  const names = [...new Set(uses.map((u) => u.name))];
  const holder = target ?? { blocks: createBlockRegistry() };
  const site = await siteCatalogOf(holder, siteId, { names });
  const verdict = judgeUses(uses, site);
  if (verdict.unsupported.length)
    throw new InvariantError(
      "catalog_unsupported",
      `the bundle uses ${verdict.unsupported.length} component(s) this site's renderer does not draw yet (catalog ${site.version}): ${verdict.unsupported
        .slice(0, 5)
        .map((f) => `${f.path}: ${f.name}`)
        .join("; ")}. Deploy the current site Worker (cloudhal deploy) first`,
      {
        siteId,
        catalogVersion: site.version,
        issues: verdict.unsupported.slice(0, MAX_ISSUES),
        total: verdict.unsupported.length,
      },
    );
  return [...new Set(verdict.unknown.map((f) => f.name))].sort();
}

/**
 * The bundle's working site, pages and entries against the target's catalog (see the module
 * comment). Returns the names the target does not know, kept as they are.
 */
export async function assertCatalog(
  siteId: string,
  bundle: SiteBundle,
  target: CatalogHolder | undefined,
): Promise<string[]> {
  const uses = bundle.nodes.flatMap((n) =>
    n.kind === "page" || n.kind === "contentEntry" || n.kind === "site"
      ? bodyUses(n.kind, JSON.parse(n.body), `nodes/${n.id}`)
      : [],
  );
  return judge(siteId, uses, target);
}

/**
 * The page, entry and site bodies an import writes (verified, `bodiesToWrite`) against the
 * target's catalog; `kinds` maps each body's hash to its snapshot refs' kind. Bodies the target
 * already holds are not written, so not checked. Returns the unknown names.
 */
export async function assertSnapshotCatalog(
  siteId: string,
  written: readonly { hash: string; body: unknown }[],
  kinds: ReadonlyMap<string, string>,
  target: CatalogHolder | undefined,
): Promise<string[]> {
  const uses = written.flatMap((b) => bodyUses(kinds.get(b.hash) ?? "", b.body, `blobs/${b.hash}`));
  return judge(siteId, uses, target);
}
