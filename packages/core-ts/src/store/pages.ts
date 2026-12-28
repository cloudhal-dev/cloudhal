/** Page writes: create (with the site's page list), update (path changes, redirects), delete. */
import { type Actor, assertValid, type Page, type Site } from "@cloudhal/core-contracts";
import { type BlockWriter, indexMarkdown, keptIndex, withoutIndex } from "../body-index.ts";
import { ConflictError, NotFoundError } from "../errors.ts";
import { nodeHash } from "../hash.ts";
import { assertUnlocked } from "../holds.ts";
import { ID_PREFIX } from "../ids.ts";
import { fillMissingSrc } from "../media/refs.ts";
import { graphCas } from "../node-marks.ts";
import { listNodes } from "../node-pages.ts";
import {
  and,
  casDeleteStatement,
  casUpdateStatement,
  hashIs,
  OpBatch,
  runOpBatch,
} from "../node-sql.ts";
import { type Creatable, uniquenessKey } from "../nodes.ts";
import { refuseListingFeatures } from "../references/listing-gate.ts";
import { checkCatalog } from "./catalog-check.ts";
import type { StoreContext } from "./context.ts";
import { canonicalPageQueries, checkPageQueries, pageFeatureUses } from "./page-queries.ts";
import { checkPagePath, pageGuard } from "./site-permalinks.ts";
import { stampSections } from "./stamps.ts";
import { checkLocalizedNode, checkTranslationLinks } from "./translations.ts";
import type { NodeWriteOptions } from "./types.ts";
import { checkReservedPath } from "./validation.ts";

export class PageEngine {
  readonly #ctx: StoreContext;

  constructor(ctx: StoreContext) {
    this.#ctx = ctx;
  }

  /** Who a write's marks name: the store's writer, else the one the caller gave (RFC-0059 A3). */
  #actor(options: Pick<NodeWriteOptions, "writer">): Actor | undefined {
    return this.#ctx.actor ?? options.writer?.actor;
  }

  #batch(siteId: string, ts: string, options: NodeWriteOptions): OpBatch {
    return new OpBatch(this.#ctx.newId(ID_PREFIX.operation), siteId, ts, this.#actor(options));
  }

  async createPage(
    site: Site,
    input: Creatable<Page>,
    options: NodeWriteOptions = {},
  ): Promise<{ page: Page; site: Site }> {
    const ts = this.#ctx.stamp();
    let draft: Page = structuredClone({
      ...input,
      schemaVersion: 1,
      id: input.id ?? this.#ctx.newId(ID_PREFIX.page),
      rev: 0,
      createdAt: ts,
      updatedAt: ts,
    });
    fillMissingSrc("page", draft);
    draft = await this.#indexSections(draft, undefined, ts, options);
    // RFC-0051 §5: migrated, and stamped where this write changes a section.
    const stamped = stampSections(draft.sections, undefined);
    draft = { ...draft, sections: stamped.sections };
    assertValid("page", draft);
    if (draft.siteId !== site.id) throw new Error("page.siteId must match site.id");
    checkReservedPath(draft.path);
    checkLocalizedNode("page", site, draft);
    // RFC-0045 step 8a: reference conditions store group ids.
    draft = await canonicalPageQueries(this.#ctx.sql, site, draft);
    // RFC-0042 §4: field queries run against the site this batch's site CAS writes over.
    await refuseListingFeatures(site.id, pageFeatureUses(site, draft), this.#ctx.graph.fieldTypes);
    checkPageQueries(site, draft);
    const linked = await checkTranslationLinks(this.#ctx, { kind: "page", site, node: draft });
    // RFC-0051 §3: the sections against the site's catalog (all new here).
    const sections = { next: stamped.migrated, stored: undefined };
    await checkCatalog(
      this.#ctx,
      { siteId: site.id, where: `page ${draft.id}`, locale: draft.locale, sections },
      options,
    );
    await this.#ctx.checkGates(site.id, undefined, draft.availability);
    const refs = await this.#ctx.assets.planRefs("page", site.id, draft, undefined);
    const page = refs.node;
    const nextSite: Site = {
      ...site,
      pageIds: [...site.pageIds, page.id],
      rev: site.rev + 1,
      updatedAt: ts,
    };
    assertValid("site", nextSite);
    await checkPagePath(this.#ctx, page, site);
    const plan = await this.#ctx.tax.planPathChange(site, ts, {
      locale: page.locale,
      wasPublished: false,
      isPublished: page.status === "published",
      oldPath: undefined,
      newPath: page.path,
      source: { kind: "page", id: page.id },
    });
    const batch = this.#batch(site.id, ts, options);
    await batch.update("site", site, nextSite);
    await batch.insert("page", page, and(pageGuard(this.#ctx, page), refs.guard, linked));
    batch.append(...refs.statements(await nodeHash(page)));
    await plan?.emit(batch);
    await runOpBatch(this.#ctx.sql, batch, {
      uniqueKind: "page",
      uniqueKey: uniquenessKey("page", page),
      diagnose: async () => {
        await checkPagePath(this.#ctx, page, site);
        await refs.diagnose();
      },
    });
    return { page, site: nextSite };
  }

  /** A site's pages in creation order. */
  list(siteId: string): Promise<Page[]> {
    return listNodes(this.#ctx.sql, { siteId, kind: "page" });
  }

  async updatePage(page: Page, options: NodeWriteOptions = {}): Promise<Page> {
    const ts = this.#ctx.stamp();
    let draft: Page = structuredClone({ ...page, rev: page.rev + 1, updatedAt: ts });
    fillMissingSrc("page", draft);
    const stored = await this.#ctx.graph.getPage(page.id);
    if (!stored || stored.rev !== page.rev)
      throw new ConflictError("page", page.id, page.rev, stored?.rev);
    checkReservedPath(draft.path, stored.path);
    draft = await this.#indexSections(draft, stored, ts, options);
    const stamped = stampSections(draft.sections, stored.sections);
    draft = { ...draft, sections: stamped.sections };
    assertValid("page", draft);
    await assertUnlocked(this.#ctx.sql, stored.siteId, [page.id], options.releaseEdit);
    // RFC-0051 §3: what this write adds or changes, against the site's catalog.
    const sections = { next: stamped.migrated, stored: stored.sections };
    await checkCatalog(
      this.#ctx,
      { siteId: stored.siteId, where: `page ${page.id}`, locale: draft.locale, sections },
      options,
    );
    await this.#ctx.checkGates(draft.siteId, stored.availability, draft.availability);
    const refs = await this.#ctx.assets.planRefs("page", draft.siteId, draft, stored);
    await checkPagePath(this.#ctx, refs.node);
    const site = await this.#ctx.graph.getSite(refs.node.siteId);
    if (!site) throw new NotFoundError("site", refs.node.siteId);
    // RFC-0045 step 8a: reference conditions store group ids.
    const next = await canonicalPageQueries(this.#ctx.sql, site, refs.node);
    checkLocalizedNode("page", site, next);
    // RFC-0042 §4: a changed field query holds only against the site it was checked with.
    const uses = pageFeatureUses(site, next, stored);
    await refuseListingFeatures(site.id, uses, this.#ctx.graph.fieldTypes);
    const siteGuard = checkPageQueries(site, next, stored)
      ? hashIs(site.id, await nodeHash(site))
      : undefined;
    const linked = await checkTranslationLinks(this.#ctx, {
      kind: "page",
      site,
      node: next,
      stored,
    });
    const sameLocale = stored.locale === next.locale;
    const plan = await this.#ctx.tax.planPathChange(site, ts, {
      locale: next.locale,
      wasPublished: sameLocale && stored.status === "published",
      isPublished: next.status === "published",
      oldPath: sameLocale ? stored.path : undefined,
      newPath: next.path,
      source: { kind: "page", id: next.id },
    });
    // `NodeWriteOptions.dryRun` (RFC-0058 §4: a live room's per-op checks).
    if (options.dryRun) return next;
    const key = uniquenessKey("page", next);
    const hash = await nodeHash(next);
    const extra = [...refs.statements(hash), ...(options.anchored?.(hash) ?? [])];
    if (!plan) {
      const r = await this.#ctx.runUnique(
        await casUpdateStatement(
          "page",
          next,
          page.rev,
          and(pageGuard(this.#ctx, next), refs.guard, siteGuard, linked, options.guard),
        ),
        { kind: "page", key, extra, author: { actor: this.#actor(options), at: ts } },
      );
      if (r.changes !== 1) {
        const rev = await this.#ctx.revOf(page.id);
        if (rev === page.rev) {
          await checkPagePath(this.#ctx, next);
          await refs.diagnose();
        }
        throw new ConflictError("page", page.id, page.rev, rev);
      }
      return next;
    }
    const batch = this.#batch(site.id, ts, options);
    await batch.update(
      "page",
      stored,
      next,
      and(pageGuard(this.#ctx, next), refs.guard, siteGuard, linked, options.guard),
    );
    batch.append(...extra);
    await plan.emit(batch);
    await runOpBatch(this.#ctx.sql, batch, {
      uniqueKind: "page",
      uniqueKey: key,
      diagnose: async () => {
        await checkPagePath(this.#ctx, next);
        await refs.diagnose();
      },
    });
    return next;
  }

  async deletePage(site: Site, page: Page): Promise<Site> {
    await assertUnlocked(this.#ctx.sql, site.id, [page.id]);
    const ts = this.#ctx.stamp();
    const nextSite: Site = {
      ...site,
      pageIds: site.pageIds.filter((id) => id !== page.id),
      rev: site.rev + 1,
      updatedAt: ts,
    };
    assertValid("site", nextSite);
    const siteHash = await nodeHash(nextSite);
    const results = await graphCas(
      this.#ctx.sql,
      [
        await casUpdateStatement("site", nextSite, site.rev),
        casDeleteStatement("page", { ...page, siteId: site.id }, hashIs(site.id, siteHash)),
        this.#ctx.assets.dropRefsStatement(page.id),
      ],
      { actor: this.#ctx.actor, at: ts },
    );
    if (results[0]?.changes !== 1)
      throw new ConflictError("site", site.id, site.rev, await this.#ctx.revOf(site.id));
    if (results[1]?.changes !== 1) {
      // Site moved forward but the page was stale: surface as conflict on the page. The site change
      // stands (pageIds no longer lists the page); callers should reload both.
      throw new ConflictError("page", page.id, page.rev, await this.#ctx.revOf(page.id));
    }
    return nextSite;
  }

  /**
   * A page with its markdown rich-text sections indexed against `stored`'s (RFC-0014 §3), or with
   * the index the caller sent when `keepIndex` and it fits (RFC-0058 §6a.3).
   */
  async #indexSections(
    page: Page,
    stored: Page | undefined,
    ts: string,
    options: Pick<NodeWriteOptions, "writer" | "keepIndex">,
  ): Promise<Page> {
    const writer: BlockWriter | undefined = options.writer;
    const before = new Map((stored?.sections ?? []).map((s) => [s.id, s]));
    const sections = await Promise.all(
      page.sections.map(async (section) => {
        if (section.kind !== "richText") return section;
        const bare = withoutIndex(section) as typeof section;
        if (bare.format !== "markdown") return bare;
        const kept = options.keepIndex ? await keptIndex(bare.body, section.blocks) : undefined;
        if (kept) return { ...bare, ...kept };
        const old = before.get(section.id);
        const previous = old?.kind === "richText" && old.format === "markdown" ? old : undefined;
        const index = await indexMarkdown({
          markdown: bare.body,
          previous: previous?.blocks,
          previousMarkdown: previous?.body,
          writer,
          at: ts,
          newId: () => this.#ctx.newId(ID_PREFIX.block),
        });
        return { ...bare, ...index };
      }),
    );
    return { ...page, sections };
  }
}
