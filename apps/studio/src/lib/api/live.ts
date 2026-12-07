/**
 * The site's `live` setting (RFC-0058 §11; packages/api `routes/live-settings.ts`): `off` until an
 * Administrator turns it on, then `presence` (phase A) or `coordination` (phase B). Person-only
 * (`site:settings`); a save is CAS on `rev` (409 `conflict`). The connections themselves are
 * `../live-client.ts`'s.
 *
 * Phase B3's controls (`routes/live-control.ts`, at `coordination` only): Stop a run and its child
 * runs (the run's own person, or editors and above) and Take over a claim (editors and above).
 */
import { json, request } from "./http.ts";

/** The levels in rollout order; a server may know more than this Studio offers. */
export type LiveLevel = "off" | "presence" | "coordination";

/** What Stop ended: the run and its child runs, and how many session runs it stopped. */
export interface StoppedRun {
  runId: string;
  runIds: string[];
  stopped: number;
}

export interface LiveSettings {
  siteId: string;
  live: string;
  rev: number;
  updatedAt?: string;
  updatedBy?: string;
}

export const liveApi = {
  settings: (siteId: string) =>
    request<{ settings: LiveSettings; levels: string[] }>(`/api/sites/${siteId}/live/settings`),
  saveSettings: (siteId: string, body: { live: LiveLevel; rev: number }) =>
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
};
