/**
 * RFC-0055 §5–§6: number repairs for the display primitives (allowed since #413 P0, which only
 * forbade inventing text). Progress and Meter clamp a written `value` into their range; Rating
 * rounds it to the nearest half and clamps it to `0…max`. A bound value is left alone: the
 * renderer clamps what it draws. Ranges that can't be read (Meter's `min ≥ max`) stay for the
 * check (`checks/display.ts`) to refuse.
 */
const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

/** `[min, max]` of a component's `value`, or undefined when it has no range to clamp into. */
function rangeOf(
  component: string,
  p: Readonly<Record<string, unknown>>,
): [number, number] | undefined {
  if (component === "Progress") {
    const max = num(p.max) ?? 100;
    return max > 0 ? [0, max] : undefined;
  }
  if (component === "Meter") {
    const min = num(p.min) ?? 0;
    const max = num(p.max);
    return max !== undefined && min < max ? [min, max] : undefined;
  }
  if (component === "Rating") return [0, num(p.max) ?? 5];
  return undefined;
}

/** `props` with `value` brought into range (see the module comment); notes say what changed. */
export function repairRanges(
  id: string,
  component: string,
  props: Record<string, unknown>,
  notes: string[],
): boolean {
  const value = num(props.value);
  const range = value === undefined ? undefined : rangeOf(component, props);
  if (value === undefined || !range) return false;
  const shown = component === "Rating" ? Math.round(value * 2) / 2 : value;
  const next = Math.min(Math.max(shown, range[0]), range[1]);
  if (next === value) return false;
  props.value = next;
  notes.push(`${id}: value ${value} → ${next}`);
  return true;
}
