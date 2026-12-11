/**
 * The site's `live` setting (RFC-0058 §11; packages/api `routes/live-settings.ts`): `off` until an
 * Administrator turns it on, then `presence` (phase A), `coordination` (phase B) or `bodies`
 * (phase D, selectable since D7: article bodies edited live through the room). Person-only
 * (`site:settings`); a save is CAS on `rev` (409 `conflict`). The connections themselves are
 * `../live-client.ts`'s.
 *
 * Phase B3's controls (`routes/live-control.ts`, at `coordination` only): Stop a run and its child
 * runs (the run's own person, or editors and above) and Take over a claim (editors and above).
 * Phase B6's work board (`routes/live-work.ts`): reorder or cancel an item, or take it yourself.
 */
import type { LiveClaim, LiveWorkItem } from "@cloudhal/core-contracts";
import { json, request } from "./http.ts";

/** The levels in rollout order; a server may know more than this Studio offers. */
export type LiveLevel = "off" | "presence" | "coordination" | "bodies";

const LIVE_ORDER: readonly string[] = [
  "off",
  "presence",
  "coordination",
  "bodies",
] satisfies LiveLevel[];

/**
 * Whether the site's `level` (as a join or the settings say it) includes `wanted`. Levels only
 * add, so one this Studio does not know (from a newer server) is above every level it knows; an
 * absent level includes none.
 */
export function liveAtLeast(level: string | undefined, wanted: LiveLevel): boolean {
  if (level === undefined) return false;
  const at = LIVE_ORDER.indexOf(level);
  return (at < 0 ? LIVE_ORDER.length : at) >= LIVE_ORDER.indexOf(wanted);
}

/**
 * Whether the site's level carries live bodies (phase D's `bodies`, or a later level a newer server
 * reports, which `liveAtLeast` reads as above all it knows).
 */
export function liveBodies(level: string | undefined): boolean {
  return liveAtLeast(level, "bodies");
}

/** What Stop ended: the run and its child runs, and how many session runs it stopped. */
export interface StoppedRun {
  runId: string;
  runIds: string[];
  stopped: number;
}

export interface LiveSettings {
  siteId: string;
  live: string;
  /** Agent identities per principal per node (RFC-0058 §6a.7): the Owner's to change, 1–1,000. */
  maxAgents?: number;
  rev: number;
  updatedAt?: string;
  updatedBy?: string;
}

export const liveApi = {
  settings: (siteId: string) =>
    request<{ settings: LiveSettings; levels: string[] }>(`/api/sites/${siteId}/live/settings`),
  saveSettings: (siteId: string, body: { live: LiveLevel; rev: number; maxAgents?: number }) =>
    request<{ settings: LiveSettings }>(`/api/sites/${siteId}/live/settings`, {
      method: "PUT",
      ...json(body),
    }),
  stopRun: (siteId: string, runId: string) =>
    request<StoppedRun>(`/api/sites/${siteId}/live/runs/${runId}/stop`, { method: "POST" }),
  takeOver: (siteId: string, node: { kind: string; id: string }, claimId: string) =>
    request<{ status: "taken"; claim: { id: string }; ended: { id: string }[] }>(
      `/api/sites/${siteId}/live/${node.kind}/${node.id}/claims/${claimId}/takeover`,
      { method: "POST" },
    ),
  /** Reorder (`order`) or cancel (`state: "abandoned"`) a work item. */
  updateWork: (
    siteId: string,
    node: { kind: string; id: string },
    workItemId: string,
    change: { state?: "planned" | "done" | "abandoned"; order?: number },
  ) =>
    request<{ status: "updated"; item: LiveWorkItem }>(
      `/api/sites/${siteId}/live/${node.kind}/${node.id}/work/${workItemId}`,
      { method: "POST", ...json(change) },
    ),
  /** Take a planned item yourself: a soft claim on its scope. */
  takeWork: (siteId: string, node: { kind: string; id: string }, workItemId: string) =>
    request<{ status: "granted"; claim: LiveClaim }>(
      `/api/sites/${siteId}/live/${node.kind}/${node.id}/work/${workItemId}/take`,
      { method: "POST", ...json({}) },
    ),
};
