/**
 * RFC-0055 §5–§6: the range rules across a display primitive's props, which a prop schema can't
 * say. Progress's `max` is above 0; Meter's `min < max`, `min ≤ low ≤ high ≤ max` and `optimum`
 * in range; Rating's `value ≤ max`. A bound value (`{path}`) is checked where it is drawn: the
 * renderer clamps it. `repairRanges` (`../repair-ranges.ts`) fixes what can be fixed safely.
 */
import type { SurfaceComponent } from "@cloudhal/core-contracts";
import type { PropsIssue } from "../../blocks.ts";
import { isObj } from "../shared.ts";

const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

type Rule = (p: Record<string, unknown>, at: string, issues: PropsIssue[]) => void;

const RULES: Readonly<Record<string, Rule>> = {
  Progress(p, at, issues) {
    const max = num(p.max);
    if (max !== undefined && max <= 0) issues.push({ path: `${at}/props/max`, message: "above 0" });
  },
  Meter(p, at, issues) {
    const min = num(p.min) ?? 0;
    const max = num(p.max);
    if (max === undefined) return;
    if (min >= max) {
      issues.push({ path: `${at}/props/max`, message: `above min (${min})` });
      return;
    }
    const low = num(p.low);
    const high = num(p.high);
    const inRange = (key: string, v: number | undefined) => {
      if (v !== undefined && (v < min || v > max))
        issues.push({
          path: `${at}/props/${key}`,
          message: `between min (${min}) and max (${max})`,
        });
    };
    inRange("low", low);
    inRange("high", high);
    inRange("optimum", num(p.optimum));
    if (low !== undefined && high !== undefined && low > high)
      issues.push({ path: `${at}/props/high`, message: `at least low (${low})` });
  },
  Rating(p, at, issues) {
    const value = num(p.value);
    const max = num(p.max) ?? 5;
    if (value !== undefined && value > max)
      issues.push({ path: `${at}/props/value`, message: `at most max (${max})` });
  },
};

/** Each display primitive's range rules (see the module comment). */
export function checkDisplay(components: readonly SurfaceComponent[], issues: PropsIssue[]): void {
  components.forEach((c, i) => {
    const rule = RULES[c.component];
    if (rule && isObj(c.props)) rule(c.props, `/components/${i}`, issues);
  });
}
