/**
 * RFC-0051 §3: the component names a write carries, so the site's catalog (`siteCatalogOf`) is
 * asked with them and a block deployed since the manifest was held is found. Used by
 * `patch_draft`/`import_surface` and by accepting a page proposal (RFC-0058 §6).
 */
import { isObj } from "../shared.ts";

/** At most this many names are collected from one write's values. */
const MAX_NAMES = 200;

/** Component names (`component`) and section types (`type` beside `kind: "component"`) in `values`. */
export function namesIn(values: readonly unknown[]): string[] {
  const names = new Set<string>();
  const stack: unknown[] = [...values];
  while (stack.length && names.size < MAX_NAMES) {
    const v = stack.pop();
    if (Array.isArray(v)) stack.push(...v);
    else if (isObj(v)) {
      if (typeof v.component === "string") names.add(v.component);
      if (v.kind === "component" && typeof v.type === "string") names.add(v.type);
      stack.push(...Object.values(v));
    }
  }
  return [...names];
}
