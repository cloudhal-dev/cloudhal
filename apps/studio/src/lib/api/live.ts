/**
 * The site's `live` setting (RFC-0058 §11; packages/api `routes/live-settings.ts`): `off` until an
 * Administrator turns it on, then `presence` (phase A). Person-only (`site:settings`); a save is
 * CAS on `rev` (409 `conflict`). The connections themselves are `../live-client.ts`'s.
 */
import { json, request } from "./http.ts";

/** The levels in rollout order; a server may know more than this Studio offers. */
export type LiveLevel = "off" | "presence";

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
};
