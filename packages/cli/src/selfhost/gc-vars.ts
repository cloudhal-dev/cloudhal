/**
 * RFC-0059 3a-C (#767): `CLOUDHAL_GC` on self-host. The admin Worker reads it (passed through as
 * text, `settings.ts`); here the start refuses an unknown phase or value before workerd runs, so
 * a typo never quietly switches a phase on or off. The image's runtime entry imports nothing but
 * `node:` and its own modules, so this repeats `@cloudhal/core-ts`'s `parseGcModes` grammar
 * (`on|report|off`, or `phase:mode` items joined by `,`), pinned to it by a test. No pattern.
 * `CLOUDHAL_DIRTY_SET` (#944) is checked likewise.
 */
import type { Env } from "./settings.ts";

/** As core-ts's `GC_PHASES` and `GC_PHASE_MODES`. */
export const GC_VAR_PHASES = ["buckets", "packs", "bundles", "bodies", "media"];
export const GC_VAR_MODES = ["on", "report", "off"];

/** What is wrong with `raw`, or undefined (unset and empty are the defaults). */
export function gcVarProblem(raw: string | undefined): string | undefined {
  const text = (raw ?? "").trim();
  if (text === "") return undefined;
  if (text.length > 200) return "CLOUDHAL_GC is longer than 200 characters";
  for (const part of text.split(",")) {
    const item = part.trim().toLowerCase();
    const colon = item.indexOf(":");
    if (colon < 0) {
      if (!GC_VAR_MODES.includes(item))
        return `CLOUDHAL_GC: "${item}" is not a mode (${GC_VAR_MODES.join(", ")}) or a phase:mode pair`;
      continue;
    }
    const phase = item.slice(0, colon).trim();
    const mode = item.slice(colon + 1).trim();
    if (!GC_VAR_PHASES.includes(phase))
      return `CLOUDHAL_GC: unknown phase "${phase}" (the phases: ${GC_VAR_PHASES.join(", ")})`;
    if (!GC_VAR_MODES.includes(mode))
      return `CLOUDHAL_GC: unknown mode "${mode}" for ${phase} (the modes: ${GC_VAR_MODES.join(", ")})`;
  }
  return undefined;
}

/** Adds `CLOUDHAL_GC`'s problem to `found`. */
export function checkGcVar(env: Env, found: string[]): void {
  const problem = gcVarProblem(env.CLOUDHAL_GC);
  if (problem) found.push(problem);
}

/** Adds what is wrong with `CLOUDHAL_DIRTY_SET` to `found`: `on`, `off` or nothing. */
export function checkDirtySetVar(env: Env, found: string[]): void {
  const text = (env.CLOUDHAL_DIRTY_SET ?? "").trim().toLowerCase();
  if (text !== "" && text !== "on" && text !== "off")
    found.push(`CLOUDHAL_DIRTY_SET: "${text.slice(0, 40)}" is neither on nor off`);
}
