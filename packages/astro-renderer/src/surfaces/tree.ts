/**
 * A surface as a tree to draw (RFC-0020 §1–§3): migrated from its catalog version (RFC-0051 §5),
 * bindings and named functions applied, visibility evaluated against the initial data, entry
 * sources loaded; hidden components left out, dropped ones (RFC-0051 §4) kept in place as drops
 * for the renderer to mark. Worker-safe.
 */

import type { ContentEntry, SurfaceComponent, SurfaceSection } from "@cloudhal/core-contracts";
import { entryPath, type PermalinkSite } from "@cloudhal/core-ts";
import type { BlockRegistry } from "@cloudhal/core-ts/blocks";
import {
  type Catalog,
  type CatalogEntry,
  checkSurface,
  createCatalog,
  type Dropped,
  evaluateCondition,
  isInteractive,
  MOTION_STAGGER,
  migrateSurface,
  OVERLAY_COMPONENTS,
  resolveProps,
  surfaceDropIndex,
} from "@cloudhal/core-ts/surfaces";
import { entryDay } from "../dates.ts";
import type { PaginationLinks } from "../kit-pagination.ts";
import type { MediaContext } from "../media.ts";
import { type MotionFields, motionAttrs } from "./motion.ts";
import type { SurfacePaging } from "./paging.ts";

/** One component of a surface, ready to draw. */
export interface SurfaceNode {
  id: string;
  component: string;
  entry: CatalogEntry;
  /** Props with bindings and functions resolved against the surface's data. */
  props: Record<string, unknown>;
  /** The props as written (bindings kept), for the interaction runtime's attributes. */
  raw: Record<string, unknown>;
  /** In a live surface: the node's visibility condition, and whether it starts hidden. */
  visible?: unknown;
  hidden?: boolean;
  /** The surface loads the interaction runtime (RFC-0020 §4). */
  live?: boolean;
  /** RFC-0024: the node's motion as `data-ch-*` attributes for its outer element (or ""). */
  motion?: string;
  /** RFC-0024 24c: a Heading or Text revealed piece by piece. */
  split?: "words" | "chars" | "lines";
  /**
   * RFC-0025 §3: the overlay a Button opens or closes (its component, and a Dialog's fallback
   * page), and the tooltip a Button or Link shows (component ids).
   */
  overlay?: { target: string; kind: string; fallback?: string };
  tip?: string;
  /** RFC-0027: on a hero carousel's first slide, its images load first (not lazy). */
  priority?: boolean;
  /**
   * RFC-0052 §6 (catalog 1.1): on a Disclosure in an `exclusive` Accordion, the Accordion's id;
   * its `<details>` share a `name`, so the browser keeps one open.
   */
  group?: string;
  /** RFC-0055 §2: on a Pagination, the page's links for its source (`SurfaceContext.paging`). */
  paging?: PaginationLinks;
  /** RFC-0053 §1: on a field or anything else a Form holds, the Form's id (form mode). */
  form?: string;
  /**
   * RFC-0053 §2: on a Form, what a post names it by, `<node>:<surface>:<component>`; absent when
   * the render has no node (`MediaContext.forms`).
   */
  formRef?: string;
  children: SurfaceNode[];
  /**
   * RFC-0051 §4: children that do not draw, each placed before `children[at]` (at the end when
   * `at` is `children.length`), so a preview labels them and the site marks them in place.
   */
  drops?: readonly { at: number; dropped: Dropped }[];
}

export interface SurfaceTree {
  section: SurfaceSection;
  /** `undefined` when the surface has no root yet (still arriving) or the root is hidden. */
  root: SurfaceNode | undefined;
  /** It has inputs or button actions: the page carries its data and the interaction runtime. */
  live: boolean;
  /** Ids of components the catalog does not know: kept, not drawn (a preview labels them). */
  unknown: string[];
  /**
   * RFC-0051 §4: what does not draw, in reading order: the whole surface (`structure`), the root,
   * or components in `drops` of their parents.
   */
  dropped: Dropped[];
  data: Record<string, unknown>;
}

/** What an entry looks like inside a surface's data (`$source: "entries"`, RFC-0020 §3). */
export interface SurfaceEntryCard {
  id: string;
  href: string;
  title: string;
  summary?: string;
  /** The day it was published, `YYYY-MM-DD` in the site's time zone (#1022). */
  published?: string;
  collection: string;
}

/** What a card needs of the site: its permalinks and its time zone. */
export type CardSite = PermalinkSite & { readonly timeZone?: string | undefined };

export function surfaceEntryCard(site: CardSite | undefined, e: ContentEntry): SurfaceEntryCard {
  return {
    id: e.id,
    href: entryPath(site, e),
    title: e.title,
    collection: e.collection,
    ...(e.summary ? { summary: e.summary } : {}),
    ...(e.publishedAt ? { published: entryDay(e.publishedAt, site?.timeZone) } : {}),
  };
}

/** The entry queries in a surface's data, by data key (`$source: "entries"`). */
export function surfaceSources(
  section: SurfaceSection,
): { key: string; collection: string; filter?: string; sort: string; limit: number }[] {
  const out = [];
  for (const [key, v] of Object.entries(section.data ?? {})) {
    if (typeof v !== "object" || v === null || (v as { $source?: unknown }).$source !== "entries")
      continue;
    const q = (v as { query?: Record<string, unknown> }).query ?? {};
    out.push({
      key,
      collection: String(q.collection ?? "posts"),
      ...(typeof q.filter === "string" ? { filter: q.filter } : {}),
      sort: typeof q.sort === "string" ? q.sort : "newest",
      limit: Math.min(Math.max(Number(q.limit) || 10, 1), 50),
    });
  }
  return out;
}

/** Sorts and trims a source's entries the way the query asks, from `offset` (a paged source's page). */
export function pickEntries(
  entries: readonly ContentEntry[],
  q: { sort: string; limit: number },
  site?: CardSite,
  offset = 0,
): SurfaceEntryCard[] {
  const at = (e: ContentEntry) => e.publishedAt ?? e.createdAt;
  // The page's source already holds only what this response may show (published, or the draft
  // in a preview), so no status filter here.
  return [...entries]
    .sort((a, b) =>
      q.sort === "title"
        ? a.title.localeCompare(b.title)
        : q.sort === "oldest"
          ? at(a).localeCompare(at(b))
          : at(b).localeCompare(at(a)),
    )
    .slice(offset, offset + q.limit)
    .map((e) => surfaceEntryCard(site, e));
}

export interface SurfaceContext {
  readonly media?: MediaContext | undefined;
  /** The deployment's registry; defaults to `media.blocks`, else the built-ins. */
  readonly registry?: BlockRegistry | undefined;
  /** Entry sources already loaded by the page, by data key (`surfaceSources`). */
  readonly sources?: Readonly<Record<string, readonly SurfaceEntryCard[]>> | undefined;
  readonly preview?: boolean | undefined;
  /** RFC-0051 §4: `Dropped.where` (default: the media's, else `sections/<id>`). */
  readonly where?: string | undefined;
  /** RFC-0055 §2: the page's paged source and its links (default: the media's). */
  readonly paging?: SurfacePaging | undefined;
}

const catalogs = new WeakMap<BlockRegistry, Catalog>();
const defaultCatalog = createCatalog();
/**
 * What keeps a surface from drawing, as "path message" lines (fence problems first): a preview
 * shows them where an invalid ```surface would otherwise draw nothing.
 */
export function surfaceProblems(
  section: SurfaceSection,
  fenceIssues: readonly { path: string; message: string }[] = [],
  registry?: BlockRegistry,
): string[] {
  const check = checkSurface(section, catalogFor(registry));
  return [...fenceIssues, ...check.issues]
    .map((i) => `${i.path} ${i.message}`)
    .concat(check.unknown.map((id) => `/components/${id} unknown component`));
}

function catalogFor(registry: BlockRegistry | undefined): Catalog {
  if (!registry) return defaultCatalog;
  let c = catalogs.get(registry);
  if (!c) {
    c = createCatalog({ blocks: registry });
    catalogs.set(registry, c);
  }
  return c;
}

/** RFC-0024: how a Heading or Text with a `split-*` reveal splits its text. */
function splitOf(c: SurfaceComponent, reveal: unknown): "words" | "chars" | "lines" | undefined {
  return typeof reveal === "string" &&
    reveal.startsWith("split-") &&
    (c.component === "Heading" || c.component === "Text") &&
    typeof c.props?.text === "string"
    ? (reveal.slice(6) as "words" | "chars" | "lines")
    : undefined;
}

/** RFC-0025 §3: what a Button opens or closes (a close without target closes its own overlay). */
function overlayOf(
  c: SurfaceComponent,
  byId: ReadonlyMap<string, SurfaceComponent>,
  within: string | undefined,
): SurfaceNode["overlay"] {
  if (c.component !== "Button") return undefined;
  const click = c.props?.onClick as Record<string, unknown> | undefined;
  if (click?.action !== "open" && click?.action !== "close") return undefined;
  const target =
    typeof click.target === "string" ? click.target : click.action === "close" ? within : undefined;
  const targetC = target ? byId.get(target) : undefined;
  if (!targetC) return undefined;
  const fallback = targetC.component === "Dialog" ? targetC.props?.fallbackHref : undefined;
  return {
    target: targetC.id,
    kind: targetC.component,
    ...(typeof fallback === "string" ? { fallback } : {}),
  };
}

/**
 * The surface as a tree to draw: unknown, unreachable and hidden components are left out, props
 * resolved against the data with the page's entry sources in place of their queries.
 */
export function surfaceTree(stored: SurfaceSection, ctx: SurfaceContext = {}): SurfaceTree {
  // RFC-0051 §5: read in today's catalog (the stored section is never changed).
  const section = migrateSurface(stored).section;
  const catalog = catalogFor(ctx.registry ?? ctx.media?.blocks);
  const check = checkSurface(section, catalog);
  const where = ctx.where ?? ctx.media?.drop?.where ?? `sections/${section.id}`;
  const drops = surfaceDropIndex(section, catalog, where, { check });
  const dropped: Dropped[] = [];
  const data: Record<string, unknown> = { ...(section.data ?? {}) };
  for (const s of surfaceSources(section)) data[s.key] = ctx.sources?.[s.key] ?? [];
  const locale = ctx.media?.locale ?? "en";
  const byId = new Map(section.components.map((c) => [c.id, c]));
  const unknown = new Set(check.unknown);
  const live = isInteractive(section);
  // RFC-0053 §2: the node this render's Forms belong to.
  const formNode = ctx.media?.forms?.node;
  // RFC-0055 §2: the page's paged source, when it is one of this surface's lists.
  const paging = ctx.paging ?? ctx.media?.paging;
  const pagingOf = (props: Record<string, unknown>) =>
    paging && paging.section === section.id && paging.key === props.source
      ? paging.links
      : undefined;
  // A surface with structural problems (a stored one never has them) draws nothing; a component
  // that is unknown or whose props do not check draws nothing, children included (`drops`).
  // A component's motion that does not check is left out; the component still draws.
  if (drops.structure)
    return {
      section,
      root: undefined,
      unknown: check.unknown,
      dropped: [drops.structure],
      data,
      live: false,
    };
  const badMotion = new Set(
    check.issues
      .filter((i) => i.path.includes("/motion"))
      .map((i) => /^\/components\/(\d+)\//.exec(i.path)?.[1]),
  );
  // RFC-0025 §3: tooltips by the component they describe.
  const tips = new Map<string, string>();
  for (const c of section.components)
    if (c.component === "Tooltip" && typeof c.props?.for === "string") tips.set(c.props.for, c.id);
  // What a parent hands its child: a staggered reveal, the overlay it sits in, image priority.
  const node = (
    id: string,
    depth: number,
    from: {
      stagger?: { reveal: string; index: number } | undefined;
      within?: string | undefined;
      priority?: boolean | undefined;
      group?: string | undefined;
      form?: string | undefined;
    } = {},
  ): SurfaceNode | undefined => {
    const { stagger, within, priority, group, form } = from;
    const c = byId.get(id);
    if (!c || unknown.has(id) || depth > 8 || drops.byId.has(id)) return undefined;
    const index = section.components.indexOf(c);
    // A live surface keeps hidden components (the runtime shows them when their condition holds).
    const shown = evaluateCondition(c.visible, data, { locale });
    if (!shown && !live) return undefined;
    const entry = catalog.get(c.component);
    if (!entry) return undefined;
    const motion = badMotion.has(String(index))
      ? undefined
      : (c.motion as MotionFields | undefined);
    // RFC-0024 §2: a staggered parent hands its reveal to its children, each a step later.
    const staggers =
      motion?.stagger === true && (MOTION_STAGGER as readonly string[]).includes(c.component);
    let i = 0;
    const inside = OVERLAY_COMPONENTS.has(c.component) && c.component !== "Tooltip" ? id : within;
    const props = resolveProps(c.props, data, { locale });
    // Catalog 1.1: an exclusive Accordion hands its id to its Disclosures.
    const accordion = c.component === "Accordion" && props.exclusive === true ? id : undefined;
    const children: SurfaceNode[] = [];
    const inPlace: { at: number; dropped: Dropped }[] = [];
    for (const k of c.children ?? []) {
      const childStagger = staggers
        ? { reveal: motion?.reveal ?? "rise", index: Math.min(i++, 12) }
        : undefined;
      const lost = drops.byId.get(k);
      if (lost) {
        inPlace.push({ at: children.length, dropped: lost });
        if (!dropped.includes(lost)) dropped.push(lost);
        continue;
      }
      const child = node(k, depth + 1, {
        stagger: childStagger,
        within: inside,
        // RFC-0027: a hero carousel's first slide is what the reader sees first.
        priority:
          priority ||
          (c.component === "Carousel" && c.props?.variant === "hero" && k === c.children?.[0]),
        group: accordion,
        // RFC-0053 §1: what a Form holds is in form mode, at any depth.
        form: c.component === "Form" ? id : form,
      });
      if (child) children.push(child);
    }
    const attrs = motionAttrs(staggers ? { ...motion, reveal: undefined } : motion, stagger);
    const split = splitOf(c, motion?.reveal);
    const overlay = overlayOf(c, byId, within);
    const tip = c.component === "Button" || c.component === "Link" ? tips.get(id) : undefined;
    const links = c.component === "Pagination" ? pagingOf(props) : undefined;
    const formRef =
      c.component === "Form" && formNode ? `${formNode}:${section.id}:${id}` : undefined;
    return {
      id,
      component: c.component,
      entry,
      ...(overlay ? { overlay } : {}),
      ...(tip ? { tip } : {}),
      ...(priority ? { priority: true } : {}),
      ...(group && c.component === "Disclosure" ? { group } : {}),
      ...(links ? { paging: links } : {}),
      ...(form ? { form } : {}),
      ...(formRef ? { formRef } : {}),
      props,
      raw: { ...(c.props ?? {}) },
      ...(live ? { live: true } : {}),
      ...(live && c.visible !== undefined ? { visible: c.visible, hidden: !shown } : {}),
      ...(attrs ? { motion: attrs } : {}),
      ...(split ? { split } : {}),
      children,
      ...(inPlace.length ? { drops: inPlace } : {}),
    };
  };
  const rootDrop = drops.byId.get("root");
  if (rootDrop) dropped.push(rootDrop);
  const root = node("root", 1);
  // RFC-0028 §3: a gallery's images show whole, their sides filled with themselves blurred.
  const galleryFit = (n: SurfaceNode, inGallery: boolean) => {
    if (inGallery && n.component === "Image" && n.props.fit === undefined)
      n.props = { ...n.props, fit: "blur-fill" };
    const g = inGallery || (n.component === "Carousel" && n.props.variant === "gallery");
    for (const k of n.children) galleryFit(k, g);
  };
  if (root) galleryFit(root, false);
  return { section, root, unknown: check.unknown, dropped, data, live };
}

/** What a page's source offers for entry sources (`GraphSource`). */
export interface SurfaceEntrySource {
  site(): Promise<CardSite>;
  entries(collection: string): Promise<ContentEntry[]>;
  entriesByFilter(filter: string): Promise<ContentEntry[]>;
}

/** One surface's entry lists as loaded, before sorting and trimming: data key, query, entries. */
export interface SourceList {
  readonly key: string;
  readonly query: ReturnType<typeof surfaceSources>[number];
  readonly entries: readonly ContentEntry[];
}

/**
 * Every entry list of the page's surfaces as loaded, by section id. A filter that no longer parses
 * (a term was removed) lists nothing rather than failing the page.
 */
export async function loadSourceLists(
  source: SurfaceEntrySource,
  sections: readonly { kind: string }[],
): Promise<Record<string, SourceList[]>> {
  const out: Record<string, SourceList[]> = {};
  for (const s of sections) {
    if (s.kind !== "surface") continue;
    const section = s as SurfaceSection;
    const lists: SourceList[] = [];
    for (const q of surfaceSources(section)) {
      const entries = q.filter
        ? await source
            .entriesByFilter(`collection:${q.collection}+${q.filter}`)
            .catch(() => [] as ContentEntry[])
        : await source.entries(q.collection);
      lists.push({ key: q.key, query: q, entries });
    }
    out[section.id] = lists;
  }
  return out;
}

/** Loads every entry source of the page's surfaces, by section id then data key (page 1). */
export async function loadSurfaceSources(
  source: SurfaceEntrySource,
  sections: readonly { kind: string }[],
): Promise<Record<string, Record<string, SurfaceEntryCard[]>>> {
  const site = sections.some((s) => s.kind === "surface") ? await source.site() : undefined;
  const lists = await loadSourceLists(source, sections);
  return Object.fromEntries(
    Object.entries(lists).map(([id, ls]) => [
      id,
      Object.fromEntries(ls.map((l) => [l.key, pickEntries(l.entries, l.query, site)])),
    ]),
  );
}
