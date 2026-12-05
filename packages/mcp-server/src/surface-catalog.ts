/**
 * RFC-0051 §3 for `patch_draft` and `import_surface`: the catalog their operations are checked
 * against is the site's own (`siteCatalogOf`, the site Worker's manifest on an admin Worker),
 * asked with the names the operations write so a block deployed since the manifest was held is
 * found; and an A2UI document written against another catalog is a carry-over (its components are
 * kept by name and reported, not refused).
 */
import type { Site } from "@cloudhal/core-contracts";
import { A2UI_BASIC_CATALOG } from "@cloudhal/core-ts/interop";
import { type Catalog, catalogOfSite, siteCatalogOf } from "@cloudhal/core-ts/surfaces";
import type { ToolContext } from "./common.ts";

/** At most this many names are collected from one call's operations. */
const MAX_NAMES = 200;

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Component names (`component`) and section types (`type` beside `kind: "component"`) in `values`. */
export function namesIn(values: readonly unknown[]): string[] {
  const names = new Set<string>();
  const stack: unknown[] = [...values];
  while (stack.length && names.size < MAX_NAMES) {
    const v = stack.pop();
    if (Array.isArray(v)) stack.push(...v);
    else if (isObj(v)) {
      if (typeof v.component === "string") names.add(v.component);
      if (v.kind === "component" && typeof v.type === "string") names.add(v.type);
      stack.push(...Object.values(v));
    }
  }
  return [...names];
}

/**
 * The site's catalog for a draft write whose operations carry `values`, and whether the admin has
 * no confirmed manifest for the site's Worker (its theme block names are then kept, not refused).
 */
export async function draftCatalog(
  ctx: ToolContext,
  site: Site,
  values: readonly unknown[],
): Promise<{ catalog: Catalog; unconfirmed: boolean }> {
  const names = namesIn(values);
  const resolved = await siteCatalogOf(ctx.store, site.id, names.length ? { names } : {});
  return {
    catalog: catalogOfSite(site.theme.name, resolved),
    unconfirmed: resolved.unconfirmed === true,
  };
}

/** Whether A2UI `messages` create the surface (`surfaceId`, or any) against another catalog. */
export function foreignA2uiCatalog(messages: readonly unknown[], surfaceId?: string): boolean {
  return messages.some((m) => {
    const create = isObj(m) ? m.createSurface : undefined;
    if (!isObj(create) || (surfaceId !== undefined && create.surfaceId !== surfaceId)) return false;
    return typeof create.catalogId === "string" && create.catalogId !== A2UI_BASIC_CATALOG;
  });
}
