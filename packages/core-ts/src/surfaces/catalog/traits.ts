/**
 * RFC-0052 §1: the primitive sets other modules check, derived from each spec's `traits` (in
 * catalog order). Their names and members are unchanged; a test pins them.
 */
import type { Traits } from "./spec.ts";
import { SPECS } from "./specs/index.ts";

const having = (pick: (t: Traits) => unknown): Set<string> =>
  new Set(SPECS.filter((s) => s.traits && pick(s.traits)).map((s) => s.name));

/** Which prop of a component names an icon (the repair maps model spellings to the set). */
export const ICON_PROPS: Readonly<Record<string, string>> = Object.fromEntries(
  SPECS.flatMap((s) => (s.traits?.iconProp ? [[s.name, s.traits.iconProp]] : [])),
);
/**
 * RFC-0025 §3: components that open over the page, in the top layer, only when the reader asks
 * (a Button's `open`, a Lightbox's thumbnails, a Tooltip's trigger): never on load or a timer.
 */
export const OVERLAY_COMPONENTS = having((t) => t.overlay);
/** The overlays a Button opens and closes (a Tooltip opens on interest in its trigger). */
export const OPENABLE = having((t) => t.openable);
/** The modal ones: they never open inside one another. */
export const MODAL_OVERLAYS = having((t) => t.modal);
/** Components whose values a reader changes: their surface loads the interaction runtime. */
export const INPUT_COMPONENTS = having((t) => t.input);
/** RFC-0022 §2: the prop each local input writes to; it must be bound with {path}. */
export const INPUT_MODEL: Readonly<Record<string, string>> = Object.fromEntries(
  SPECS.flatMap((s) => (s.traits?.input?.model ? [[s.name, s.traits.input.model]] : [])),
);
/**
 * RFC-0053 §1: the field primitives a Form may hold (`traits.formControl`); stage B's form checks
 * read it. Stage A's own fields are here; P6c adds the older ones with `name` and `required`.
 */
export const FORM_CONTROLS = having((t) => t.formControl);
