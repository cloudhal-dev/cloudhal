/**
 * RFC-0051 §1: the catalog's version and each entry's stability. Primitives and built-in blocks
 * share `CATALOG_VERSION`; their metadata is a side table here, so `blocks.ts` stays under the
 * size limit and the compat gate (`scripts/catalog-compat.ts`) reads one place. Theme blocks
 * declare `stability` on their `BlockType` (optional, `stable` by default) and carry no version.
 * Data only, Worker-safe.
 */
import type { Stability } from "../../block-meta.ts";
import type { CatalogEntry } from "./index.ts";

export type { Stability } from "../../block-meta.ts";

/** `<major>.<minor>`, compared numerically (1.10 > 1.7). A breaking change needs a new major. */
export const CATALOG_VERSION = "1.0";
/** What a section without `catalogVersion` counts as. */
export const UNSTAMPED_VERSION = "1.0";

export interface CatalogEntryMeta {
  /** The catalog version that added it. */
  readonly since: string;
  readonly stability: Stability;
  /** Deprecated entries stay valid through `removeAfterMajor`, then move to `REMOVED`. */
  readonly deprecated?: {
    readonly since: string;
    readonly removeAfterMajor: number;
    readonly replacement?: string;
  };
}

const CATALOG_VERSION_PATTERN = /^(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,3})$/;

/** `[major, minor]` of a `<major>.<minor>` version; `undefined` when it is not one. */
export function parseCatalogVersion(v: string): readonly [number, number] | undefined {
  if (v.length > 8 || !CATALOG_VERSION_PATTERN.test(v)) return undefined;
  const [major, minor] = v.split(".").map(Number);
  return [major as number, minor as number];
}

/** Negative when `a` is older than `b`, 0 when equal, positive when newer. Throws on a bad version. */
export function compareCatalogVersions(a: string, b: string): number {
  const pa = parseCatalogVersion(a);
  const pb = parseCatalogVersion(b);
  if (!pa || !pb) throw new Error(`not a catalog version (<major>.<minor>): ${pa ? b : a}`);
  return pa[0] - pb[0] || pa[1] - pb[1];
}

export const catalogMajor = (v: string): number => parseCatalogVersion(v)?.[0] ?? Number.NaN;

const STABLE_1_0: CatalogEntryMeta = Object.freeze({ since: "1.0", stability: "stable" });

/**
 * Every built-in primitive (RFC-0020 §2). A new primitive gets `since` of the catalog version it
 * ships in; a test fails when one is missing here.
 */
export const PRIMITIVE_META: Readonly<Record<string, CatalogEntryMeta>> = Object.freeze({
  Stack: STABLE_1_0,
  Row: STABLE_1_0,
  Grid: STABLE_1_0,
  Columns: STABLE_1_0,
  Band: STABLE_1_0,
  Card: STABLE_1_0,
  Spacer: STABLE_1_0,
  Divider: STABLE_1_0,
  Heading: STABLE_1_0,
  Text: STABLE_1_0,
  Markdown: STABLE_1_0,
  Image: STABLE_1_0,
  Button: STABLE_1_0,
  Link: STABLE_1_0,
  Badge: STABLE_1_0,
  Stat: STABLE_1_0,
  Icon: STABLE_1_0,
  Quote: STABLE_1_0,
  List: STABLE_1_0,
  Toggle: STABLE_1_0,
  Select: STABLE_1_0,
  Slider: STABLE_1_0,
  Chart: STABLE_1_0,
  Table: STABLE_1_0,
  NumberField: STABLE_1_0,
  TextField: STABLE_1_0,
  Checkbox: STABLE_1_0,
  RadioGroup: STABLE_1_0,
  Tabs: STABLE_1_0,
  TabPanel: STABLE_1_0,
  Accordion: STABLE_1_0,
  Disclosure: STABLE_1_0,
  Scrolly: STABLE_1_0,
  Step: STABLE_1_0,
  ScrollProgress: STABLE_1_0,
  Marquee: STABLE_1_0,
  Counter: STABLE_1_0,
  Carousel: STABLE_1_0,
  Dialog: STABLE_1_0,
  Drawer: STABLE_1_0,
  Popover: STABLE_1_0,
  Tooltip: STABLE_1_0,
  Lightbox: STABLE_1_0,
});

/** Cloudhal's own block types (RFC-0015 §4). The four lowercase names are frozen (RFC-0051 §2). */
export const BUILT_IN_BLOCK_META: Readonly<Record<string, CatalogEntryMeta>> = Object.freeze({
  callout: STABLE_1_0,
  button: STABLE_1_0,
  embed: STABLE_1_0,
  faq: STABLE_1_0,
});

/**
 * An entry's stability and, for built-ins, its version. A theme block has no `since`; its
 * `stability` defaults to `stable` (RFC-0051 Decision 4).
 */
export function catalogEntryMeta(e: CatalogEntry): {
  readonly since?: string;
  readonly stability: Stability;
  readonly replacement?: string;
} {
  const table = e.kind === "primitive" ? PRIMITIVE_META : BUILT_IN_BLOCK_META;
  const meta = Object.hasOwn(table, e.name) ? table[e.name] : undefined;
  if (meta)
    return {
      since: meta.since,
      stability: meta.stability,
      ...(meta.deprecated?.replacement ? { replacement: meta.deprecated.replacement } : {}),
    };
  return { stability: e.kind === "block" ? (e.type.stability ?? "stable") : "stable" };
}

/** Component names by tier, in catalog order (MCP `get_catalog`). */
export function catalogTiers(entries: readonly CatalogEntry[]): Record<Stability, string[]> {
  const tiers: Record<Stability, string[]> = { stable: [], experimental: [], deprecated: [] };
  for (const e of entries) tiers[catalogEntryMeta(e).stability].push(e.name);
  return tiers;
}
