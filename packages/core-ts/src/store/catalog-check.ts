/**
 * RFC-0051 §3 "Write rules": `checkCatalog`, run beside `checkGates` in the page, entry and site
 * writers, so for every authoring writer (MCP, REST and Studio, Decision 1).
 *
 * - **What is checked.** Only what the write adds or changes compared with the stored node
 *   (`uses.ts`): changed sections' props and surfaces (`checkComponentSections`), a changed body's
 *   directives and fences, and the names written fresh. A stored component left alone, or edited
 *   under its stored name, is never refused (invariant 3). Callers pass migrated sections
 *   (`migrateSurface` runs first, in `stampSections`).
 * - **Against what.** The catalog of the renderer serving the site (`siteCatalogOf`): the site
 *   Worker's manifest on an admin Worker, this release's catalog on Node. Asked with the fresh
 *   names, so a name the held manifest lacks makes the admin ask the site once more before it is
 *   called unknown. No answer: catalog 1.0 and the admin's own bundle.
 * - **Refusals.** A fresh name the site's renderer does not draw yet: 409 `catalog_unsupported`. A
 *   fresh name no registry of the site knows: 422 `unknown_component`. Both list the nearest names
 *   the site knows (`details.issues[].alternatives`).
 * - **Kept and reported** (`CatalogReport.unknownBlocks`, block types and surface components):
 *   names a carry-over writer brings (`carryOver`), stored ones, and fresh unknown ones under the
 *   rollback flag (`unknownComponents: "keep"`). Experimental and deprecated entries are saved
 *   with `warnings`.
 * - **Unconfirmed sites** (owner decision 2026-12-05): when the admin has no confirmed manifest for
 *   the site's Worker (`SiteCatalog.unconfirmed`: an old Worker, one that does not answer, a
 *   manifest that does not fit), a fresh unknown theme block name (lowercase: a component section's
 *   `type`, a directive, a block in a surface or a body fence) is kept and reported, as before
 *   D2, since the admin's bundle is not the site's theme. A fresh unknown primitive is still 422
 *   and the 409 rules are unchanged. Node, the playground and a store without `catalog` refuse.
 */
import type { ContentEntry, Section } from "@cloudhal/core-contracts";
import { bodyDirectives, unknownBlockTypes } from "../body-blocks.ts";
import { InvariantError } from "../errors.ts";
import { type Catalog, createCatalog } from "../surfaces/catalog/index.ts";
import { keptWhenUnconfirmed, siteCatalogOf } from "../surfaces/catalog/support.ts";
import {
  type CatalogUse,
  fenceUses,
  migratedSections,
  sectionUses,
} from "../surfaces/catalog/uses.ts";
import { type CatalogFinding, judgeUses } from "../surfaces/catalog/verdict.ts";
import { checkCaptions } from "./caption-check.ts";
import type { StoreContext } from "./context.ts";
import { checkFormWrites } from "./form-writes.ts";
import type { CatalogWriteOptions, UnknownComponents } from "./types.ts";
import { checkBodyDirectives, checkComponentSections } from "./validation.ts";

/** What one write puts in front of the catalog. */
export interface CatalogWrite {
  readonly siteId: string;
  /** Opens refusal messages: `page <id>`, `body`, `chrome.footer.region`. */
  readonly where: string;
  /** The node's language: a `controls` video needs captions in it (RFC-0055 §9). */
  readonly locale?: string;
  /** Sections as written (migrated), with the stored node's (as stored). */
  readonly sections?: {
    readonly next: readonly Section[];
    readonly stored: readonly Section[] | undefined;
    /** A section's JSON Pointer (default `/sections/<i>`). */
    readonly at?: (i: number) => string;
  };
  /** A markdown body as written, with the stored one, at `path` (an entry's `/body/value`). */
  readonly markdown?: {
    readonly next: string;
    readonly stored: string | undefined;
    readonly path: string;
  };
}

/** `CLOUDHAL_CATALOG_UNKNOWN`'s value as the store option (`keep`; anything else refuses). */
export const unknownComponentsFrom = (value: string | undefined): UnknownComponents =>
  value?.trim().toLowerCase() === "keep" ? "keep" : "refuse";

const directiveNames = (markdown: string | undefined): Set<string> =>
  new Set(markdown?.includes("::") ? bodyDirectives(markdown).map((d) => d.name) : []);

/** A markdown body's directive and fence names, fresh when the stored body did not use them. */
export function markdownUses(next: string, stored: string | undefined, path: string): CatalogUse[] {
  if (next === stored) return [];
  const before = directiveNames(stored);
  const directives = [...directiveNames(next)].map(
    (name): CatalogUse => ({ name, kind: "directive", path, fresh: !before.has(name) }),
  );
  return [...directives, ...fenceUses(next, stored, path)];
}

/** Every name the write uses, and the ids of the sections it adds or changes. */
function usesOf(w: CatalogWrite): { uses: CatalogUse[]; changed: ReadonlySet<string> } {
  const uses: CatalogUse[] = [];
  let changed: ReadonlySet<string> = new Set();
  if (w.sections) {
    const { next, stored } = w.sections;
    const at = w.sections.at ?? ((i: number) => `/sections/${i}`);
    const before = stored ? migratedSections(stored) : undefined;
    const r = sectionUses(next, before, at);
    changed = r.changed;
    uses.push(...r.uses);
    const was = new Map((before ?? []).map((s) => [s.id, s]));
    next.forEach((s, i) => {
      if (s.kind !== "richText" || s.format !== "markdown" || !changed.has(s.id)) return;
      const old = was.get(s.id);
      const prior = old?.kind === "richText" && old.format === "markdown" ? old.body : undefined;
      uses.push(...markdownUses(s.body, prior, `${at(i)}/body`));
    });
  }
  if (w.markdown) uses.push(...markdownUses(w.markdown.next, w.markdown.stored, w.markdown.path));
  return { uses, changed };
}

const refusal = (where: string, findings: readonly CatalogFinding[]) =>
  `${where}: ${findings.map((f) => `${f.path}: ${f.message}`).join("; ")}`;

/** Checks one write against the site's catalog (see the module comment); throws its refusals. */
export async function checkCatalog(
  ctx: StoreContext,
  w: CatalogWrite,
  options: CatalogWriteOptions = {},
): Promise<void> {
  // RFC-0053 §6: a Form change needs `forms:write`, carry-over writers included.
  checkFormWrites(
    w.where,
    {
      next: { sections: w.sections?.next, markdown: w.markdown?.next },
      stored: { sections: w.sections?.stored, markdown: w.markdown?.stored },
    },
    options,
  );
  const { uses, changed } = usesOf(w);
  const fresh = [...new Set(uses.filter((u) => u.fresh).map((u) => u.name))];
  const site = await siteCatalogOf(ctx.graph, w.siteId, fresh.length ? { names: fresh } : {});
  const verdict = judgeUses(uses, site);
  if (!options.carryOver && verdict.unsupported.length)
    throw new InvariantError(
      "catalog_unsupported",
      `${refusal(w.where, verdict.unsupported)}. Deploy the current site Worker (cloudhal deploy) first, or use another component`,
      { siteId: w.siteId, catalogVersion: site.version, issues: verdict.unsupported },
    );
  // an unconfirmed site keeps its theme's block names (the module comment); primitives stay strict
  const unknown = site.unconfirmed
    ? verdict.unknown.filter((f) => !keptWhenUnconfirmed(f.name))
    : verdict.unknown;
  if (!options.carryOver && ctx.graph.unknownComponents !== "keep" && unknown.length)
    throw new InvariantError("unknown_component", refusal(w.where, unknown), {
      siteId: w.siteId,
      issues: unknown,
    });
  const catalog = createCatalog({ blocks: site.blocks, omit: site.omit });
  if (w.sections) checkComponentSections(catalog, w.sections.next, w.where, changed);
  if (w.markdown && w.markdown.next !== w.markdown.stored)
    checkBodyDirectives(catalog, w.markdown.next, w.where);
  checkCaptions({ ...w, changed });
  options.onCatalog?.({ warnings: verdict.warnings, unknownBlocks: unknownNames(catalog, w) });
}

/** Every block type, directive and surface component the written node uses that `catalog` lacks. */
function unknownNames(catalog: Catalog, w: CatalogWrite): string[] {
  const names = new Set(
    unknownBlockTypes(catalog.blocks, { sections: w.sections?.next, markdown: w.markdown?.next }),
  );
  for (const s of w.sections?.next ?? [])
    if (s.kind === "surface")
      for (const c of s.components) if (!catalog.get(c.component)) names.add(c.component);
  return [...names].sort();
}

/** An entry's markdown body: its changed blocks and fresh names, against the site's catalog. */
export function checkEntryBody(
  ctx: StoreContext,
  entry: { readonly draft: ContentEntry; readonly stored: ContentEntry | undefined },
  options: CatalogWriteOptions,
): Promise<void> {
  const { draft, stored } = entry;
  const before = stored?.body.format === "markdown" ? stored.body.value : undefined;
  const markdown = { next: draft.body.value, stored: before, path: "/body/value" };
  const write = { siteId: draft.siteId, where: "body", locale: draft.locale, markdown };
  return checkCatalog(ctx, write, options);
}
