/**
 * RFC-0054 §1: what a primitive is for (`intent`) and its documentation (`docs`), on every spec.
 * English only and agent-facing, like the prompt's rule lines; no reader sees them. They are
 * wording: the compat gate (`catalog-golden.json`) leaves them out, so editing them needs no
 * version bump. The prompt tiers, `get_catalog`, `docs/catalog` and the skill's `components.md`
 * all read them, through the renderers in `surfaces/docs/`.
 */

/** The jobs a reader's need falls under: the groups of `components.md` and the index. */
export const JOBS = [
  "lay-out",
  "read",
  "show",
  "decide",
  "compare",
  "compute",
  "navigate",
  "contact",
] as const;
export type Job = (typeof JOBS)[number];

/** A job's heading in `components.md` and `llms.txt`. */
export const JOB_TITLES: Readonly<Record<Job, string>> = {
  "lay-out": "Lay out",
  read: "Read",
  show: "Show",
  decide: "Decide",
  compare: "Compare",
  compute: "Compute",
  navigate: "Navigate",
  contact: "Contact",
};

/**
 * The on-demand topics (RFC-0054 §2): today's long rule lines, moved into the prompt's tiers in
 * P4b. `forms` arrives with RFC-0053.
 */
export const TOPIC_IDS = [
  "bindings",
  "inputs",
  "calculators",
  "motion",
  "effects",
  "icons",
  "overlays",
  "bodies",
  "forms",
] as const;
export type TopicId = (typeof TOPIC_IDS)[number];

export interface PrimitiveIntent {
  /** The group in `components.md` and the index. */
  readonly job: Job;
  /** 1–3 needs, "page through a list of articles"; the first ≤ 60 characters (the index line). */
  readonly needs: readonly string[];
  /** When to use something else: "the reader moves through items themselves → Carousel rail". */
  readonly not?: string;
  /** Other names repaired to this one at write time (§6); unambiguous only. */
  readonly aliases?: readonly string[];
  /** Other names this is suggested for, never repaired to (§5): `Slideshow` on Carousel. */
  readonly suggestFor?: readonly string[];
  /** Lowercase English words that preselect this entry's chunk in Build chat (§3). */
  readonly cues?: readonly string[];
}

export interface PrimitiveDocs {
  /** One sentence. */
  readonly summary: string;
  /** `core`: its chunk is always in the core tier. */
  readonly tier: "core" | "extended";
  /** Topics this component needs alongside it. */
  readonly topics?: readonly TopicId[];
  /** The "Don't" list of its doc. */
  readonly dont?: readonly string[];
  /** The accessibility pattern and what the renderer does for it. */
  readonly a11y: string;
  /** What readers see without scripts. */
  readonly noJs: string;
}

/** The longest first need: it is the entry's line in the index tier. */
export const NEED_MAX = 60;
