/**
 * The items of a release as the `auto`-mode low-risk check sees them (RFC-0008 §10.3): what each
 * item does, the assets riding with articles, corrections (RFC-0019 §2.4), derived gates added
 * or moved earlier on live articles (RFC-0042 §3.5, classed like `schedule_unpublish`) and
 * articles whose pinned version holds blocks that do not draw (RFC-0051 §4).
 */
import type { ReleaseItemRisk } from "@cloudhal/agent-runtime";
import type { ContentEntry } from "@cloudhal/core-contracts";
import {
  addedCorrections,
  advancesDerivedGate,
  entriesWithDrops,
  formSourceOf,
  type SiteGraphStore,
} from "@cloudhal/core-ts";
import { hasExpiryRules } from "@cloudhal/core-ts/fields";
import { changedForms, nodeForms } from "@cloudhal/core-ts/surfaces";
import type { StoredReleaseItem } from "@cloudhal/schedules";
import { nodeVersion } from "./release-nodes.ts";

type Items = readonly Pick<StoredReleaseItem, "item" | "deps">[];

/** What the graph says about a release's items, by node id (§10.3). */
export interface ReleaseFacts {
  readonly corrects?: ReadonlySet<string>;
  readonly expires?: ReadonlySet<string>;
  readonly drops?: ReadonlySet<string>;
  /** RFC-0053 §6: the target adds or changes a reader form. */
  readonly forms?: ReadonlySet<string>;
}

/** The items as the low-risk check sees them (§10.3). */
export function releaseRisk(items: Items, facts: ReleaseFacts = {}) {
  const has = (set: ReadonlySet<string> | undefined, id: string) => set?.has(id) === true;
  return items.map(
    (p): ReleaseItemRisk => ({
      kind: p.item.kind,
      nodeId: p.item.nodeId,
      nodeKind: p.item.nodeKind,
      live: p.item.base !== undefined,
      deps: p.deps,
      ...(has(facts.corrects, p.item.nodeId) ? { corrects: true } : {}),
      ...(has(facts.expires, p.item.nodeId) ? { expires: true } : {}),
      ...(has(facts.drops, p.item.nodeId) ? { drops: true } : {}),
      ...(has(facts.forms, p.item.nodeId) ? { forms: true } : {}),
    }),
  );
}

/** A live article item's two versions: the one live now and the one the release publishes. */
async function versions(graph: SiteGraphStore, siteId: string, item: StoredReleaseItem["item"]) {
  if (item.kind !== "set" || item.nodeKind !== "contentEntry" || !item.base) return undefined;
  const ref = { id: item.nodeId, kind: item.nodeKind };
  const after = await nodeVersion<ContentEntry>(graph, siteId, { ...ref, ...item.target });
  const before = await nodeVersion<ContentEntry>(graph, siteId, { ...ref, ...item.base });
  return after && before ? { before, after } : undefined;
}

/** RFC-0019 §2.4: the release's articles whose target adds a correction to the live version. */
export async function releaseCorrections(
  graph: SiteGraphStore,
  siteId: string,
  items: readonly Pick<StoredReleaseItem, "item">[],
): Promise<Set<string>> {
  const out = new Set<string>();
  for (const { item } of items) {
    if (item.kind !== "set" || item.nodeKind !== "contentEntry") continue;
    const ref = { id: item.nodeId, kind: item.nodeKind };
    const after = await nodeVersion<ContentEntry>(graph, siteId, { ...ref, ...item.target });
    if (!after?.corrections?.length) continue;
    const before = item.base
      ? await nodeVersion<ContentEntry>(graph, siteId, { ...ref, ...item.base })
      : undefined;
    if (addedCorrections(before, after).length > 0) out.add(item.nodeId);
  }
  return out;
}

/**
 * RFC-0042 §3.5: the release's live articles whose target adds a derived gate or moves it
 * earlier, under the site's current rules (a release that changes the rules changes the site,
 * which is never low risk anyway).
 */
export async function releaseExpiries(
  graph: SiteGraphStore,
  siteId: string,
  items: readonly Pick<StoredReleaseItem, "item">[],
): Promise<Set<string>> {
  const out = new Set<string>();
  for (const { item } of items) {
    const v = await versions(graph, siteId, item);
    if (!v) continue;
    const site = await graph.getSite(v.after.siteId);
    if (!site || !hasExpiryRules(site)) continue;
    const group = v.after.translation?.group;
    const original = group && group !== v.after.id ? await graph.getContentEntry(group) : undefined;
    const side = (entry: ContentEntry) => ({ site, entry, original });
    if (advancesDerivedGate(side(v.before), side(v.after))) out.add(item.nodeId);
  }
  return out;
}

/** RFC-0051 §4: the release's articles whose pinned version holds blocks that do not draw. */
export async function releaseDrops(
  graph: SiteGraphStore,
  siteId: string,
  items: readonly Pick<StoredReleaseItem, "item">[],
): Promise<Set<string>> {
  const targets: ContentEntry[] = [];
  for (const { item } of items) {
    if (item.kind !== "set" || item.nodeKind !== "contentEntry") continue;
    const ref = { id: item.nodeId, kind: item.nodeKind };
    const target = await nodeVersion<ContentEntry>(graph, siteId, { ...ref, ...item.target });
    if (target) targets.push(target);
  }
  return targets.length > 0 ? entriesWithDrops(graph, siteId, targets) : new Set();
}

/**
 * RFC-0053 §6: the release's items whose target adds or changes a reader form against the version
 * live today. Such a release waits for a person who holds `forms:write`, in every mode.
 */
export async function releaseForms(
  graph: SiteGraphStore,
  siteId: string,
  items: readonly Pick<StoredReleaseItem, "item">[],
): Promise<Set<string>> {
  const out = new Set<string>();
  for (const { item } of items) {
    if (item.kind !== "set" || !FORM_NODES.has(item.nodeKind)) continue;
    const ref = { id: item.nodeId, kind: item.nodeKind };
    const after = formSourceOf(
      item.nodeKind,
      await nodeVersion(graph, siteId, { ...ref, ...item.target }),
    );
    if (!after.sections?.length && !after.markdown?.includes("Form")) continue;
    const before = item.base
      ? formSourceOf(item.nodeKind, await nodeVersion(graph, siteId, { ...ref, ...item.base }))
      : {};
    if (changedForms(nodeForms(before), nodeForms(after)).length > 0) out.add(item.nodeId);
  }
  return out;
}

const FORM_NODES = new Set(["page", "contentEntry", "site"]);

/** Every fact the low-risk check of a release needs, read from the graph. */
export async function releaseRiskFor(
  graph: SiteGraphStore,
  siteId: string,
  items: Items,
): Promise<ReleaseItemRisk[]> {
  return releaseRisk(items, {
    corrects: await releaseCorrections(graph, siteId, items),
    expires: await releaseExpiries(graph, siteId, items),
    drops: await releaseDrops(graph, siteId, items),
    forms: await releaseForms(graph, siteId, items),
  });
}
