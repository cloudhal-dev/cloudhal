/**
 * RFC-0053 §6 (kept by RFC-0057 §6) on the REST side: a publish that adds or changes a reader form
 * needs `forms:write` of the person publishing it, or of the person approving someone's request
 * to. Agents never reach the REST API (`scopes.ts`); their publishes wait in the MCP server.
 */
import { holds, type Scope } from "@cloudhal/agent-runtime";
import type { Site } from "@cloudhal/core-contracts";
import {
  type FormChange,
  pendingFormChanges,
  type SiteGraphStore,
  snapshotFormChanges,
} from "@cloudhal/core-ts";
import { missingScope } from "./errors.ts";
import { diffRefs } from "./own.ts";

/** The Forms publishing `snapshotId` (or, without one, the current state) adds or changes. */
export async function publishFormChanges(
  store: SiteGraphStore,
  site: Site,
  snapshotId?: string,
): Promise<FormChange[]> {
  if (snapshotId === undefined)
    return pendingFormChanges(store, site.id, await store.pendingChanges(site.id));
  const target = await store.getSnapshot(snapshotId);
  const live = site.publishedSnapshotId
    ? await store.getSnapshot(site.publishedSnapshotId)
    : undefined;
  return snapshotFormChanges(store, diffRefs(live?.nodes ?? [], target?.nodes ?? []));
}

/** The refusal's words: which Forms, by node and ref. */
export const formsNamed = (changes: readonly FormChange[]): string =>
  changes.map((c) => `${c.node.id}:${c.ref}`).join(", ");

/** Throws 403 `missing_scope` when the publish carries a Form and `scopes` lack `forms:write`. */
export async function assertFormsPublish(
  store: SiteGraphStore,
  site: Site,
  scopes: readonly Scope[],
  snapshotId?: string,
): Promise<void> {
  if (holds(scopes, "forms:write")) return;
  const changes = await publishFormChanges(store, site, snapshotId);
  if (changes.length === 0) return;
  throw missingScope(
    "forms:write",
    `this publish adds or changes a reader form (${formsNamed(changes)}); a person who holds forms:write publishes it`,
  );
}
