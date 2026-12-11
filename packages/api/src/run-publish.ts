/**
 * RFC-0058 §6: "Publishing always goes through approval as today. The person who started a run
 * can't be the only approver of what that run proposed." A pending `publish` request whose changes
 * include a run's work is not approved by the person behind that run (the run's agent key's
 * creator, `OwnershipResolver.personOf`); like `own_request`, they may still deny it, and nothing
 * stops them publishing the state themselves where their role allows (that is publishing, not
 * approving an agent's request).
 *
 * What counts as the run's work, read cheaply from what is already stored, for the nodes the
 * publish changes (the pending changes, or the requested snapshot against what is live), since
 * the live snapshot was made:
 * - audit rows with a `run_id` (session runs and automation runs) of tools that write, allowed and
 *   `ok` (a live room's checkpoint writes one per op, with its run);
 * - body proposals a run filed (`body_proposals.run_id`) and someone accepted;
 * - page proposals a run filed (`page_proposals.run_id`, RFC-0058 C3) and someone accepted, all of
 *   it or some components (`partial`).
 */
import type { Approval, OwnershipResolver } from "@cloudhal/agent-runtime";
import type { Actor, Site } from "@cloudhal/core-contracts";
import type { SiteGraphStore } from "@cloudhal/core-ts";
import { defineTools } from "@cloudhal/mcp-server/tools";

/** Node ids per statement (D1 binds at most 100 parameters). */
const CHUNK = 90;

let writers: Set<string> | undefined;
/** Tools that change content (not read-only), whose run rows mean the run changed a node. */
function writingTools(): Set<string> {
  writers ??= new Set(
    defineTools()
      .filter((t) => t.annotations.readOnlyHint !== true)
      .map((t) => t.name),
  );
  return writers;
}

/** The node ids a publish changes, and when what is live was made. */
async function publishScope(
  store: SiteGraphStore,
  site: Site,
  snapshotId: string | undefined,
): Promise<{ ids: string[]; since: string }> {
  const live = site.publishedSnapshotId
    ? await store.snapshotRefs.header(site.publishedSnapshotId)
    : undefined;
  const since = live?.createdAt ?? "";
  if (snapshotId && !live) {
    const target = await store.snapshotRefs.refs(snapshotId);
    return { ids: (target ?? []).map((n) => n.id), since };
  }
  const diff =
    snapshotId && live
      ? await store.diffSnapshots(live.id, snapshotId)
      : await store.pendingChanges(site.id);
  const ids = [
    ...diff.added.map((n) => n.id),
    ...diff.removed.map((n) => n.id),
    ...diff.changed.map((c) => c.after.id),
  ];
  return { ids: [...new Set(ids)], since };
}

/** The actors of runs whose work on `ids` (since `since`) is in the publish. */
async function runActors(
  store: SiteGraphStore,
  siteId: string,
  scope: { ids: string[]; since: string },
): Promise<Actor[]> {
  const out = new Map<string, Actor>();
  const tools = writingTools();
  for (let i = 0; i < scope.ids.length; i += CHUNK) {
    const ids = scope.ids.slice(i, i + CHUNK);
    const marks = ids.map(() => "?").join(", ");
    const rows = await store.sql.all<{ tool: string; actor_kind: string; actor_id: string }>(
      `SELECT DISTINCT tool, actor_kind, actor_id FROM audit WHERE site_id = ? AND node_id IN (${marks})
         AND run_id IS NOT NULL AND decision = 'allow' AND outcome = 'ok' AND at > ?`,
      [siteId, ...ids, scope.since],
    );
    for (const r of rows)
      if (tools.has(r.tool)) out.set(r.actor_id, { kind: r.actor_kind, id: r.actor_id } as Actor);
    const accepted = await store.sql.all<{ actor: string }>(
      `SELECT DISTINCT actor FROM body_proposals WHERE site_id = ? AND node_id IN (${marks})
         AND run_id IS NOT NULL AND status = 'accepted' AND decided_at > ?`,
      [siteId, ...ids, scope.since],
    );
    const pages = await store.sql.all<{ actor: string }>(
      `SELECT DISTINCT actor FROM page_proposals WHERE site_id = ? AND node_id IN (${marks})
         AND run_id IS NOT NULL AND status IN ('accepted', 'partial') AND decided_at > ?`,
      [siteId, ...ids, scope.since],
    );
    for (const r of [...accepted, ...pages]) {
      const actor = JSON.parse(r.actor) as Actor;
      out.set(actor.id, actor);
    }
  }
  return [...out.values()];
}

/**
 * Whether `personId` started a run whose work the pending `publish` request carries (see the
 * module comment). False for other requests.
 */
export async function startedRunIn(
  deps: { store: SiteGraphStore; ownership: OwnershipResolver },
  request: Approval,
  personId: string,
): Promise<boolean> {
  if (request.tool !== "publish" || !request.siteId) return false;
  const site = await deps.store.getSite(request.siteId);
  if (!site) return false;
  const input = (request.input ?? {}) as { snapshotId?: unknown };
  const snapshotId = typeof input.snapshotId === "string" ? input.snapshotId : undefined;
  const scope = await publishScope(deps.store, site, snapshotId);
  if (scope.ids.length === 0) return false;
  for (const actor of await runActors(deps.store, site.id, scope))
    if ((await deps.ownership.personOf(actor)) === personId) return true;
  return false;
}
