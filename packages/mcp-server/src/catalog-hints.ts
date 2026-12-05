/**
 * RFC-0051 §3: the next step after a catalog refusal. The refusal's `details.issues` carry the
 * names and props that fit (`alternatives`, `allowedProps`, `allowedValues`), so the hint points
 * the agent at them rather than repeating them.
 */
import type { InvariantCode } from "@cloudhal/core-ts";

const HINTS: Partial<Record<InvariantCode, string>> = {
  unknown_component:
    "use one of details.issues[].alternatives, the nearest names this site knows (get_catalog lists every component, list_block_types every block type); another theme's names cannot be added here",
  catalog_unsupported:
    "this site's renderer is older than that component: use one of details.issues[].alternatives, or ask a person to deploy the current site (cloudhal deploy) first",
  invalid_props:
    "fix the props at details.issues[].path: allowedProps and allowedValues list what fits there; list_block_types has each block's props",
};

/** The next step for a catalog refusal; undefined for other codes. */
export const catalogHint = (code: InvariantCode): string | undefined => HINTS[code];
