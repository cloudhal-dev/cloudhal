/** The Owner's approvals of a copy for `cloudhal pull` (RFC-0064, api `routes/export-grants.ts`). */
import { json, listOf, request } from "./http.ts";

/** An approval that has not ended. */
export interface RunningExport {
  id: string;
  createdAt: string;
  /** The code's end while the command has not taken it, then the token's. */
  expiresAt: string;
  /** The command has taken the code and can read the site. */
  started: boolean;
}

const base = (siteId: string) => `/api/sites/${encodeURIComponent(siteId)}/export-grants`;

export const exportGrantsApi = {
  /** Whether this server takes approvals: a deployment with accounts, from RFC-0064 on. */
  available: () =>
    request<{ exportGrants?: number }>("/api/health").then((h) => h?.exportGrants === 1),
  /** 403 `fresh_sign_in_required` for a sign-in older than 15 minutes. */
  approve: (siteId: string, challenge: string) =>
    request<{ id: string; code: string; expiresAt: string }>(base(siteId), {
      method: "POST",
      ...json({ challenge }),
    }),
  /** Ask only where `available`: 404 elsewhere. */
  running: (siteId: string) =>
    request<{ grants: RunningExport[] }>(base(siteId)).then((r) =>
      listOf<RunningExport>(r?.grants),
    ),
  stop: (siteId: string, id: string) =>
    request<void>(`${base(siteId)}/${encodeURIComponent(id)}`, { method: "DELETE" }),
};
