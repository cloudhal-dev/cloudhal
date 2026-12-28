/**
 * Who may change `Site.history` (RFC-0059 §4.4, #677): only a person holding `site:settings`,
 * because `history.squash` gives up the content of old snapshots for good.
 *
 * The store does not know who is writing, so it refuses by default: every site writer (MCP tools,
 * REST's chrome, design and collection routes, Build chat, field operations, page writes) goes
 * through `updateSite` or writes the site it read, and a change of the field without
 * `history: "set"` is refused (403 `missing_scope`). Only `PUT /api/sites/:siteId`, person-only
 * by `ROUTE_SCOPES`, sets it. Imports write rows, not `updateSite`: `sync-published.ts` keeps the
 * target's setting. A write that carries the stored value on is no change. Worker-safe.
 */
import type { Site } from "@cloudhal/core-contracts";
import { InvariantError } from "../errors.ts";
import { canonicalJson } from "../hash.ts";

/** The scope a change needs (agent-runtime's person-only `site:settings`). */
export const HISTORY_SETTING_SCOPE = "site:settings";

const text = (site: Pick<Site, "history"> | undefined) => canonicalJson(site?.history ?? {});

/** Refuses a write that changes `history`, unless the caller vouches for the person. */
export function checkHistorySetting(
  next: Pick<Site, "history">,
  stored: Pick<Site, "history"> | undefined,
  options: { readonly history?: "set" | undefined },
): void {
  if (options.history === "set" || text(next) === text(stored)) return;
  throw new InvariantError(
    "missing_scope",
    `history: how long old snapshots keep their content is a person's setting; ask a person who holds ${HISTORY_SETTING_SCOPE} (an Administrator or the Owner) to change it in Site settings`,
    { scope: HISTORY_SETTING_SCOPE, field: "history" },
  );
}
