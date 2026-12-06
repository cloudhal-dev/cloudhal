/**
 * RFC-0053 §2: `resolveForm` finds a post's Form in the **published** snapshot only. A draft, an
 * unpublished node, another site's node and an unknown id all give `null` (the endpoint answers
 * `404`), as `SiteComments` does for entries. Snapshots never change, so specs are memoised per
 * isolate by `snapshotId + ref` (`FormSpecCache`, at most 256). Worker-safe.
 */
import type { ContentEntry, FormRef, Page, Site, SurfaceSection } from "@cloudhal/core-contracts";
import { bodySurfaces, noticeOf } from "@cloudhal/core-ts/surfaces";
import { type FormSpec, formRefString, formSpecOf } from "./spec.ts";

/** What the resolver reads from the published snapshot (the renderer's `GraphSource` gives it). */
export interface PublishedNodes {
  readonly siteId: string;
  readonly snapshotId: string;
  page(id: string): Promise<Page | undefined>;
  /** The published site node, for its notices (RFC-0053 §7); absent: no notice is named. */
  site?(): Promise<Site | undefined>;
  entry(id: string): Promise<ContentEntry | undefined>;
  /** The node's public path in this snapshot (the answer returns there). */
  path(
    node:
      | { readonly kind: "page"; readonly page: Page }
      | {
          readonly kind: "entry";
          readonly entry: ContentEntry;
        },
  ): Promise<string> | string;
}

/** A published Form and the page it is on. */
export interface ResolvedForm {
  readonly spec: FormSpec;
  readonly snapshotId: string;
  readonly page: { readonly path: string; readonly title?: string };
  /** The node's language, copied into the delivered document. */
  readonly locale?: string;
  /** RFC-0053 §7: the version of the notice the page showed for the Form's purpose. */
  readonly notice?: number;
}

/** The notice version of `purpose` in the published site, when there is one. */
async function noticeVersion(source: PublishedNodes, purpose: string): Promise<number | undefined> {
  return noticeOf(await source.site?.(), purpose)?.version;
}

function sectionOf(
  sections: readonly { kind: string; id: string }[],
  surfaceId: string,
): SurfaceSection | undefined {
  const s = sections.find((x) => x.kind === "surface" && x.id === surfaceId);
  return s as SurfaceSection | undefined;
}

async function resolveUncached(source: PublishedNodes, ref: FormRef): Promise<ResolvedForm | null> {
  const page = ref.nodeId.startsWith("page_") ? await source.page(ref.nodeId) : undefined;
  if (page) {
    if (page.siteId !== source.siteId || page.status !== "published") return null;
    const section = sectionOf(page.sections, ref.surfaceId);
    const spec = section && formSpecOf(section, ref);
    if (!spec) return null;
    const path = await source.path({ kind: "page", page });
    const notice = await noticeVersion(source, spec.purpose);
    return {
      spec,
      snapshotId: source.snapshotId,
      page: { path, title: page.title },
      locale: page.locale,
      ...(notice ? { notice } : {}),
    };
  }
  const entry = await source.entry(ref.nodeId);
  if (!entry || entry.siteId !== source.siteId || entry.status !== "published") return null;
  if (entry.body.format !== "markdown") return null;
  const fence = bodySurfaces(entry.body.value).find((f) => f.section.id === ref.surfaceId);
  const spec = fence && formSpecOf(fence.section, ref);
  if (!spec) return null;
  const path = await source.path({ kind: "entry", entry });
  const notice = await noticeVersion(source, spec.purpose);
  return {
    spec,
    snapshotId: source.snapshotId,
    page: { path, title: entry.title },
    locale: entry.locale,
    ...(notice ? { notice } : {}),
  };
}

/** The published Form `ref` names, or `null`. */
export function resolveForm(source: PublishedNodes, ref: FormRef): Promise<ResolvedForm | null> {
  return resolveUncached(source, ref);
}

/** Per-isolate memo of resolved Forms by snapshot and ref (an LRU of `max` entries). */
export class FormSpecCache {
  readonly #max: number;
  readonly #map = new Map<string, Promise<ResolvedForm | null>>();

  constructor(max = 256) {
    this.#max = max;
  }

  resolve(source: PublishedNodes, ref: FormRef): Promise<ResolvedForm | null> {
    const key = `${source.snapshotId}\u0000${formRefString(ref)}`;
    const known = this.#map.get(key);
    if (known) {
      this.#map.delete(key);
      this.#map.set(key, known);
      return known;
    }
    const next = resolveUncached(source, ref);
    // A failed read is asked again; a `null` (no such Form) is remembered like a spec.
    next.catch(() => this.#map.delete(key));
    this.#map.set(key, next);
    while (this.#map.size > this.#max) {
      const oldest = this.#map.keys().next().value;
      if (oldest === undefined) break;
      this.#map.delete(oldest);
    }
    return next;
  }

  get size(): number {
    return this.#map.size;
  }
}
