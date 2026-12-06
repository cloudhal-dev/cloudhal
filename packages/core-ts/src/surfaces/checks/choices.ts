/**
 * RFC-0053 §1: the rules across a CheckboxGroup's props a prop schema can't say. Option values are
 * unique (each is what a ticked box writes), and `minItems ≤ maxItems ≤` the number of options.
 * A bound value is checked where it is drawn: only option values are shown ticked.
 */
import type { SurfaceComponent } from "@cloudhal/core-contracts";
import type { PropsIssue } from "../../blocks.ts";
import { isObj } from "../shared.ts";

const int = (v: unknown): number | undefined => (Number.isInteger(v) ? Number(v) : undefined);

/** Each CheckboxGroup's option and count rules (see the module comment). */
export function checkChoices(components: readonly SurfaceComponent[], issues: PropsIssue[]): void {
  components.forEach((c, i) => {
    if (c.component !== "CheckboxGroup" || !isObj(c.props)) return;
    const at = `/components/${i}/props`;
    const options = Array.isArray(c.props.options) ? c.props.options : [];
    const seen = new Set<string>();
    options.forEach((o, j) => {
      const value = isObj(o) && typeof o.value === "string" ? o.value : undefined;
      if (value === undefined) return;
      if (seen.has(value))
        issues.push({ path: `${at}/options/${j}/value`, message: "unique among the options" });
      seen.add(value);
    });
    const min = int(c.props.minItems);
    const max = int(c.props.maxItems);
    if (max !== undefined && max > options.length)
      issues.push({
        path: `${at}/maxItems`,
        message: `at most the number of options (${options.length})`,
      });
    if (min !== undefined && min > (max ?? options.length))
      issues.push({
        path: `${at}/minItems`,
        message: `at most ${max === undefined ? "the number of options" : "maxItems"} (${max ?? options.length})`,
      });
  });
}
