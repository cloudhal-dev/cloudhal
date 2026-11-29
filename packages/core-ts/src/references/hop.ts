/**
 * RFC-0045 step 8c ("Amended in 8"): the members a one-hop condition (`venue.city eq istanbul`)
 * reads, one rule for every evaluator. For an entry and one group its reference holds, the member
 * is `pickMember`'s among the members the view shows: in the entry's language, else the default
 * language's under `default-with-notice`, in the reference's one target collection. Its values
 * are `resolveFields` with its same-site original, as its `entry_list_values` rows are built, so
 * the SQL semi-join (`list-values/query-sql.ts`) reads the same values.
 *
 * Views: the site's (renderer) passes the members it shows (published, gated); the editor's
 * (`queryContentEntries`: API, MCP, Studio) every member not archived (`editorHopMembers`).
 */
import type { ContentEntry, Site } from "@cloudhal/core-contracts";
import type { SqlDriver } from "@cloudhal/storage";
import type { HopValues } from "../fields/query.ts";
import { type FieldsOriginal, type ResolvedFields, resolveFields } from "../fields/resolve.ts";
import { originalIdOf } from "../list-values/rows.ts";
import { pickMember } from "./members.ts";
import { getGroupMembers } from "./reads.ts";

/** What the hop reads of a site. */
export type HopSite = Pick<Site, "defaultLocale" | "localization"> &
  Parameters<typeof resolveFields>[0];

/** The members a view shows, by group, and how to find a member's original (any status). */
export interface HopMembers {
  readonly shown: ReadonlyMap<string, readonly ContentEntry[]>;
  readonly originalOf: (member: ContentEntry) => FieldsOriginal | undefined;
}

/** The hop values for one entry (its locale), with each member resolved once. */
export function hopValuesFor(
  site: HopSite,
  entry: Pick<ContentEntry, "locale">,
  members: HopMembers,
  cache: Map<string, ResolvedFields> = new Map(),
): HopValues {
  return (via, groupId) => {
    const picked = pickMember(groupId, members.shown.get(groupId) ?? [], {
      locale: entry.locale,
      defaultLocale: site.defaultLocale,
      fallback: site.localization?.fallback,
      collections: [via.target],
    });
    if (!picked) return undefined;
    const m = picked.member;
    let values = cache.get(m.id);
    if (!values) {
      values = resolveFields(site, m, members.originalOf(m));
      cache.set(m.id, values);
    }
    return values;
  };
}

/** Members by group with their originals looked up among `pool` (a group's original is a member). */
export function hopMembersIn(
  shown: ReadonlyMap<string, readonly ContentEntry[]>,
  pool: readonly ContentEntry[],
): HopMembers {
  const byId = new Map(pool.map((e) => [e.id, e]));
  return {
    shown,
    originalOf: (m) => {
      const id = originalIdOf(m);
      return id === undefined ? undefined : byId.get(id);
    },
  };
}

/** The editor's view (step 8c): every member of the groups that is not archived, one read. */
export async function editorHopMembers(
  sql: SqlDriver,
  siteId: string,
  groups: readonly string[],
): Promise<HopMembers> {
  const read = await getGroupMembers(sql, siteId, groups);
  const all = [...read.values()].flat();
  const shown = new Map(
    [...read].map(([g, members]) => [g, members.filter((m) => m.status !== "archived")]),
  );
  return hopMembersIn(shown, all);
}
