/**
 * RFC-0052 §1: one `PrimitiveSpec` per built-in primitive, which the catalog (`PRIMITIVES`), the
 * version table (`PRIMITIVE_META`), the trait sets (`traits.ts`) and, from P1b, the renderer's
 * markup derive from. A spec is a `PrimitiveType` plus its `CatalogEntryMeta`, so every consumer
 * of the catalog keeps working. Data and pure functions only, Worker-safe.
 */
import type { PrimitiveType } from "./props.ts";
import type { CatalogEntryMeta } from "./version.ts";

/** The markup a theme renders (RFC-0052 §6); 1 until a theme opts into 2. */
export type MarkupVersion = 1 | 2;

/** A state written as a present-or-absent `data-<state>` attribute (never `data-state`). */
export type PresenceState =
  | "open"
  | "closed"
  | "selected"
  | "checked"
  | "disabled"
  | "invalid"
  | "pending"
  | "current"
  | "playing"
  | "complete"
  | "low"
  | "high"
  | "optimum"
  | "fallback"
  | "active"
  | "paused";

/** The ids a part's attributes may point at (`aria-controls`, `for`, …). */
export interface PartIds {
  readonly root: string;
  /** The HTML id of the node's `index`-th child (a Tabs' TabPanel), so a part can point at it. */
  child(index: number): string;
  part(name: string, n?: number): string;
}

/** Where a node sits among its siblings. */
export interface Position {
  readonly index: number;
  readonly count: number;
}

/** One element of a primitive's markup: `root`, or a named part (`data-slot="<slot>-<part>"`). */
export interface PartSpec<S> {
  /** Frozen per markup version. */
  readonly tag: string;
  /** Declared here, never returned by `attrs`. */
  readonly role?: string;
  /** The class the renderer writes today; frozen for catalog major 1. New parts have none. */
  readonly legacyClass?: `ch-${string}`;
  /** `data-<state>`, present or absent. */
  readonly states?: readonly PresenceState[];
  /** `data-orientation="horizontal|vertical"`, the one valued state. */
  readonly orientation?: true;
  /** States the browser owns; CSS uses the native selector, never a `data-*` copy. */
  readonly native?: readonly ("open" | "checked" | "popover-open")[];
  readonly cssVars?: readonly `--ch-${string}`[];
  /** Pure: the same state and ids always give the same attributes. */
  readonly attrs?: (state: S, ids: PartIds, n?: number) => Readonly<Record<string, string>>;
}

/** What other modules need to know about a primitive (replaces the sets once in `props.ts`). */
export interface Traits {
  /** Opens over the page, in the top layer, only when the reader asks (RFC-0025 §3). */
  readonly overlay?: true;
  /** A Button opens and closes it. */
  readonly openable?: true;
  /** Modal: never opens inside another modal overlay. */
  readonly modal?: true;
  /** A reader changes its value; `model` is the prop it writes to (bound with {path}). */
  readonly input?: { readonly model?: "value" | "checked" };
  /** The prop that names an icon of the curated set (RFC-0026). */
  readonly iconProp?: string;
  /** Reserved for RFC-0053. */
  readonly formControl?: true;
}

/** RFC-0054 §1: what a primitive is for. A placeholder until that RFC lands. */
// biome-ignore lint/suspicious/noEmptyInterface: filled by RFC-0054.
export interface PrimitiveIntent {}

/** RFC-0054 §1: a primitive's documentation. A placeholder until that RFC lands. */
// biome-ignore lint/suspicious/noEmptyInterface: filled by RFC-0054.
export interface PrimitiveDocs {}

export interface PrimitiveSpec<S = unknown> extends PrimitiveType, CatalogEntryMeta {
  /**
   * Kebab-case and unique: the root's `data-slot`, and the prefix of its parts' (`tabs-list`).
   * Set explicitly where the default kebab-case is wrong (TabPanel's is `tabs-panel`).
   */
  readonly slot: string;
  readonly traits?: Traits;
  /** Pure. */
  readonly state?: (props: Readonly<Record<string, unknown>>, at: Position) => S;
  /** Must have `root`. */
  readonly parts: Readonly<Record<string, PartSpec<S>>>;
  /** Parts that differ in markup 2; `null`: gone in v2. */
  readonly markupParts?: { readonly 2?: Readonly<Record<string, PartSpec<S> | null>> };
  readonly pattern?:
    | "tabs"
    | "dialog"
    | "disclosure"
    | "radio-group"
    | "slider"
    | "carousel"
    | "tooltip"
    | "switch";
  readonly runtime?:
    | "surface"
    | "overlay"
    | "carousel"
    | "motion"
    | "ambient"
    | "tabs"
    | "table"
    | "form";
  /** Kit-strings keys the renderer prints; checked against `en.ts` in astro-renderer. */
  readonly strings?: readonly string[];
  readonly intent?: PrimitiveIntent;
  readonly docs?: PrimitiveDocs;
  readonly interop?: { readonly a2ui?: string; readonly jsonRender?: string };
}

export const definePrimitive = <S>(spec: PrimitiveSpec<S>): PrimitiveSpec<S> => Object.freeze(spec);

/** A spec as the catalog's `PrimitiveType`: today's fields, in today's order. */
export const primitiveType = (s: PrimitiveSpec): PrimitiveType => ({
  name: s.name,
  title: s.title,
  ...(s.description !== undefined ? { description: s.description } : {}),
  category: s.category,
  props: s.props,
  children: s.children,
  example: s.example,
});
