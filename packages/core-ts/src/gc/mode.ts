/**
 * `CLOUDHAL_GC` (RFC-0059 3a-C, #767; #676 decision 2): what the retention sweep does, per phase.
 *
 * - `on`: collect; `report`: run every step up to the re-check and record what would go (marks stay
 *   `marked`, nothing is deleted); `off`: skip the phase.
 * - A plain `on|report|off` sets every phase; `packs:on,bodies:report` sets phases one by one over
 *   the defaults; both may be mixed (`report,packs:on`), later items winning.
 * - Unset or empty: the defaults. Buckets and media `on`, after a release of reports (#769); packs
 *   and bundles `on`, since they are caches a reader rebuilds; bodies `report` until site-keyed
 *   writes (#766) have shipped with a release of reports (#787), since deleted bytes cannot come
 *   back.
 *
 * An unknown phase or value throws `GcModeError`: a typo must not quietly switch a phase on or
 * off. Parsed by splitting on `,` and `:`, no pattern. Worker-safe.
 */

/** The sweep's phases, in the order a pass runs them. */
export const GC_PHASES = ["buckets", "packs", "bundles", "bodies", "media"] as const;
export type GcPhase = (typeof GC_PHASES)[number];

export const GC_PHASE_MODES = ["on", "report", "off"] as const;
export type GcPhaseMode = (typeof GC_PHASE_MODES)[number];

export type GcModes = Readonly<Record<GcPhase, GcPhaseMode>>;

/**
 * The defaults (#676 decision 2, as 3a-E left them, #769): buckets and media `on` after 0.17's
 * release of reports, packs and bundles `on` as caches, bodies `report` until #787.
 */
export const GC_DEFAULT_MODES: GcModes = {
  buckets: "on",
  packs: "on",
  bundles: "on",
  bodies: "report",
  media: "on",
};

export class GcModeError extends Error {
  override readonly name = "GcModeError";
}

const isMode = (v: string): v is GcPhaseMode => (GC_PHASE_MODES as readonly string[]).includes(v);
const isPhase = (v: string): v is GcPhase => (GC_PHASES as readonly string[]).includes(v);

/** The longest value read; `CLOUDHAL_GC` is an operator's setting, but never scanned unbounded. */
const MAX_LENGTH = 200;

/** The modes `raw` (a `CLOUDHAL_GC` value) sets; throws `GcModeError` on anything unknown. */
export function parseGcModes(raw: string | undefined): GcModes {
  const text = (raw ?? "").trim();
  if (text === "") return GC_DEFAULT_MODES;
  if (text.length > MAX_LENGTH) throw new GcModeError(`CLOUDHAL_GC is longer than ${MAX_LENGTH}`);
  const modes: Record<GcPhase, GcPhaseMode> = { ...GC_DEFAULT_MODES };
  for (const part of text.split(",")) {
    const item = part.trim().toLowerCase();
    const colon = item.indexOf(":");
    if (colon < 0) {
      if (!isMode(item))
        throw new GcModeError(
          `CLOUDHAL_GC: "${item}" is not a mode (on, report, off) or a phase:mode pair (${GC_PHASES.join(", ")})`,
        );
      for (const phase of GC_PHASES) modes[phase] = item;
      continue;
    }
    const phase = item.slice(0, colon).trim();
    const mode = item.slice(colon + 1).trim();
    if (!isPhase(phase))
      throw new GcModeError(
        `CLOUDHAL_GC: unknown phase "${phase}" (the phases: ${GC_PHASES.join(", ")})`,
      );
    if (!isMode(mode))
      throw new GcModeError(
        `CLOUDHAL_GC: unknown mode "${mode}" for ${phase} (the modes: ${GC_PHASE_MODES.join(", ")})`,
      );
    modes[phase] = mode;
  }
  return modes;
}

/** `packs:on,bodies:report,…` for every phase, as logs and reports print it. */
export function describeGcModes(modes: GcModes): string {
  return GC_PHASES.map((p) => `${p}:${modes[p]}`).join(",");
}

/** Every phase `report`, keeping `off` phases off: what `--dry-run` runs. */
export function reportOnly(modes: GcModes): GcModes {
  const out = { ...modes };
  for (const p of GC_PHASES) if (out[p] === "on") out[p] = "report";
  return out;
}
