/** Site writes: create, and the CAS update with the footer region, theme config, brand assets and collection permalinks. */

import { assertValid, type Site } from "@cloudhal/core-contracts";
import type { SqlStatement } from "@cloudhal/storage";
import { checkTimeZone, isTimeZone } from "../availability.ts";
import { type CollectionCount, type CollectionInfo, collectionRegistry } from "../collections.ts";
import { ConflictError, InvariantError, isOpGuardViolation, NotFoundError } from "../errors.ts";
import { stampNotices } from "../form-notices.ts";
import { nodeHash } from "../hash.ts";
import { checkHosts, hostStatements, hostsOf } from "../hosts.ts";
import { ID_PREFIX } from "../ids.ts";
import { settleListValues } from "../list-values/backfill.ts";
import { planListState } from "../list-values/site-plan.ts";
import { fillMissingSrc } from "../media/refs.ts";
import { type GraphStatement, graphCas, WHOLE_SITE_HOLD_MS, wholeSiteMark } from "../node-marks.ts";
import { and, casUpdateStatement, hashIs, insertNodeStatement } from "../node-sql.ts";
import { type Creatable, uniquenessKey } from "../nodes.ts";
import { changedPermalinks } from "../permalinks.ts";
import type { SiteGuard } from "../search.ts";
import { pointerMove } from "../squash/pointer.ts";
import { migrateSurface } from "../surfaces.ts";
import { checkCatalog } from "./catalog-check.ts";
import { planDeclarations } from "./collection-paths.ts";
import type { StoreContext } from "./context.ts";
import { checkHistorySetting } from "./history-setting.ts";
import { planFieldDefinitions } from "./site-fields.ts";
import { planListings } from "./site-listings.ts";
import { planPermalinks } from "./site-permalinks.ts";
import { stampRegion } from "./stamps.ts";
import type { SiteWriteOptions } from "./types.ts";
import { checkThemeConfig } from "./validation.ts";

export class SiteEngine {
  readonly #ctx: StoreContext;

  constructor(ctx: StoreContext) {
    this.#ctx = ctx;
  }

  async create(input: Creatable<Site>): Promise<Site> {
    const ts = this.#ctx.stamp();
    const site: Site = {
      ...input,
      schemaVersion: 1,
      id: input.id ?? this.#ctx.newId(ID_PREFIX.site),
      rev: 0,
      createdAt: ts,
      updatedAt: ts,
    };
    assertValid("site", site);
    checkHistorySetting(site, undefined, {});
    checkTimeZone(site.timeZone);
    checkThemeConfig(this.#ctx.graph.themeSettings, site.theme.config, undefined);
    await planFieldDefinitions(this.#ctx, undefined, site);
    await planListings(this.#ctx, undefined, site);
    // RFC-0034 §4: a hostname belongs to one site of the installation.
    const hosts = hostsOf(site);
    await checkHosts(this.#ctx.sql, hosts);
    const hash = await nodeHash(site);
    // RFC-0042 §4: a new site's listed collections are empty, so their list values are ready.
    const lists = await planListState(undefined, site);
    await this.#ctx.runUnique(await insertNodeStatement("site", site, ts), {
      kind: "site",
      key: uniquenessKey("site", site),
      extra: [
        ...hostStatements(hosts, { siteId: site.id, hash }),
        ...lists.statements(hash, ts),
        // RFC-0059 A7: an older build that is still running may write to it without marks.
        wholeSiteMark(site.id, { actor: undefined, at: ts }, WHOLE_SITE_HOLD_MS),
      ],
      author: { actor: this.#ctx.actor, at: ts },
    });
    return site;
  }

  /**
   * `updateSite` with statements in the same batch, guarded on the site's new hash. `dryRun`
   * runs every check (schema, hosts, RFC-0038 permalink overlaps) and returns the site that would
   * be written, without writing it: the MCP tool's precheck, so a refused call never waits for a
   * person.
   */
  async update(
    site: Site,
    extra?: (guard: SiteGuard, at: string) => SqlStatement[],
    options: SiteWriteOptions = {},
  ): Promise<Site> {
    const next: Site = structuredClone({
      ...site,
      rev: site.rev + 1,
      updatedAt: this.#ctx.stamp(),
    });
    fillMissingSrc("site", next);
    const stored = await this.#ctx.graph.getSite(site.id);
    // RFC-0053 §7: a notice's version names one text; the store raises it when the text changes.
    if (next.forms) next.forms = stampNotices(next.forms, stored?.forms);
    // RFC-0051 §5: the region is migrated, and stamped when this write changes it.
    if (next.chrome?.footer?.region)
      next.chrome.footer.region = stampRegion(
        next.chrome.footer.region,
        stored?.chrome?.footer?.region,
      );
    assertValid("site", next);
    // RFC-0059 §4.4: `history` is a person's setting.
    checkHistorySetting(next, stored, options);
    // RFC-0025 §2: the footer's region is a surface, checked like a page's; RFC-0051 §3: when
    // this write changes it, against the site's catalog.
    const region = next.chrome?.footer?.region;
    if (region) {
      if (region.kind !== "surface")
        throw new InvariantError("invalid_surface", "chrome.footer.region: a surface section");
      const was = stored?.chrome?.footer?.region;
      await checkCatalog(
        this.#ctx,
        {
          siteId: site.id,
          where: "chrome.footer.region",
          locale: next.defaultLocale,
          sections: {
            next: [migrateSurface(region).section],
            stored: was ? [was] : undefined,
            at: () => "/chrome/footer/region",
          },
        },
        options,
      );
    }
    // Only a config that changes is checked: values a theme change made misfit stay as written.
    if (this.#ctx.graph.themeSettings && next.theme.config !== undefined)
      checkThemeConfig(this.#ctx.graph.themeSettings, next.theme.config, stored?.theme.config);
    // §4.1: a known zone needs no read; an unknown one is refused unless it is the stored one.
    if (next.timeZone !== undefined && !isTimeZone(next.timeZone))
      checkTimeZone(next.timeZone, stored?.timeZone);
    // RFC-0025: the brand's logos are uses of their assets (checked, made canonical, indexed).
    // RFC-0034 §4: rewritten only when the hostnames change.
    const hosts = hostsOf(next);
    const hostsChanged = !stored || JSON.stringify(hostsOf(stored)) !== JSON.stringify(hosts);
    if (hostsChanged) await checkHosts(this.#ctx.sql, hosts);
    // RFC-0038 §3: a moved collection template leaves a prefix redirect, in this batch.
    if (stored && stored.rev !== site.rev && changedPermalinks(stored, next).length > 0)
      throw new ConflictError("site", site.id, site.rev, stored.rev);
    const permalinks = await planPermalinks(this.#ctx, stored, next);
    // RFC-0040 §3: a collection in use stays declared; a new one claims a free prefix.
    const declared = await planDeclarations(this.#ctx, stored, next);
    // RFC-0041 §6: field definitions follow their rules, and a plain edit never loses a value.
    const fields = await planFieldDefinitions(this.#ctx, stored, next);
    // RFC-0042 §4: stage 3 settings fit the fields, and sections keep the list fields they use.
    const listings = await planListings(this.#ctx, stored, next);
    const refs = await this.#ctx.assets.planRefs("site", site.id, next, stored);
    const written = refs.node;
    if (options.dryRun) return written;
    // RFC-0059 §4.4: a pointer moves only to a snapshot with its content, which is then kept.
    const pointer = pointerMove(this.#ctx.sql, written, stored);
    // RFC-0042 §4: a collection whose list definitions change is not ready until rebuilt.
    const lists = await planListState(stored, written);
    const s = await casUpdateStatement(
      "site",
      written,
      site.rev,
      and(
        pointer?.guard,
        refs.guard,
        permalinks?.guard,
        declared?.guard,
        fields?.guard,
        listings?.guard,
      ),
    );
    const hash = await nodeHash(written);
    const more = [
      ...(hostsChanged ? hostStatements(hosts, { siteId: site.id, hash }) : []),
      ...(extra?.({ siteId: site.id, hash }, written.updatedAt) ?? []),
      ...refs.statements(hash),
      ...((await permalinks?.statements(hash)) ?? []),
      ...lists.statements(hash, written.updatedAt),
      ...(pointer?.statements(hashIs(site.id, hash)) ?? []),
    ];
    const r = await this.#run([s, ...more], written.updatedAt);
    if (r.changes !== 1) {
      const rev = await this.#ctx.revOf(site.id);
      if (rev === site.rev) {
        await pointer?.diagnose();
        await permalinks?.diagnose();
        await declared?.diagnose();
        await fields?.diagnose();
        await listings?.diagnose();
        await refs.diagnose();
      }
      throw new ConflictError("site", site.id, site.rev, rev);
    }
    if (lists.changed.length > 0)
      await settleListValues(this.#ctx.sql, site.id, { collections: lists.changed });
    return written;
  }

  /** RFC-0040: the registry, with entry counts per status from one grouped query. */
  async collections(siteId: string): Promise<CollectionInfo[]> {
    const site = await this.#ctx.graph.getSite(siteId);
    if (!site) throw new NotFoundError("site", siteId);
    const rows = await this.#ctx.sql.all<CollectionCount>(
      `SELECT json_extract(body, '$.collection') AS collection, json_extract(body, '$.status') AS status,
         COUNT(*) AS count FROM nodes WHERE site_id = ? AND kind = 'contentEntry' GROUP BY 1, 2`,
      [siteId],
    );
    return collectionRegistry(site, rows);
  }

  /** The CAS with its anchored statements and marks; a failed `op_guards` assertion is a miss. */
  async #run(statements: GraphStatement[], at: string): Promise<{ changes: number }> {
    try {
      const [r] = await graphCas(this.#ctx.sql, statements, { actor: this.#ctx.actor, at });
      return r ?? { changes: 0 };
    } catch (e) {
      if (isOpGuardViolation(e)) return { changes: 0 };
      throw e;
    }
  }
}
