/**
 * Reader forms (RFC-0057 §3, §6, §7; packages/api/src/routes/forms.ts): the site's form settings
 * and destinations. Every call is a person's (`site:settings`), never an agent's. A change to the
 * destinations and a new signing secret need a recent sign-in (403 `fresh_sign_in_required`);
 * secrets are write-only and shown once. There is no call that reads a post: Cloudhal keeps none.
 */
import type { FormRef } from "@cloudhal/core-contracts";
import { json, query, request } from "./http.ts";

export type FormProvider = "mailbox" | "webhook" | "sheet-script" | "form-endpoint" | "worker";

export interface FormDestination {
  id: string;
  provider: FormProvider;
  label: string;
  /** All of the site's Forms, or the listed ones. */
  forms: "all" | FormRef[];
  to?: string[];
  url?: string;
  binding?: string;
  replyTo?: string;
}

/** A destination as a save sends it: without an `id` the server gives it one. */
export type FormDestinationInput = Omit<FormDestination, "id"> & { id?: string };

export interface FormSettings {
  siteId: string;
  enabled: boolean;
  protection: "pow" | "turnstile";
  turnstileSiteKey: string | null;
  allowWithoutScript: boolean;
  blockedWords: string[];
  destinations: FormDestination[];
  rate: number;
  rev: number;
  updatedAt: string | null;
  updatedBy: string | null;
}

export type FormSettingsPatch = Partial<
  Pick<
    FormSettings,
    "enabled" | "protection" | "turnstileSiteKey" | "allowWithoutScript" | "blockedWords" | "rate"
  >
> & { destinations?: FormDestinationInput[] };

export interface FormSecretInfo {
  updatedAt: string;
  updatedBy: string;
}

export type FormDeliveryCode =
  | "delivered"
  | "refused"
  | "timeout"
  | "failed"
  | "no_transport"
  | "no_secret";

export interface FormDeliveryResult {
  destinationId: string;
  code: FormDeliveryCode;
  /** The status the destination answered, when it answered. */
  status?: number;
}

/** A field of a Form as the person approving it reads it (no answers: Cloudhal keeps none). */
export interface FormCollectField {
  name: string;
  /** The primitive: `TextField`, `TextArea`, `Select`, … */
  component: string;
  /** A TextField's `kind`: `email`, `tel`, `url` or `text`. */
  kind?: string;
  required: boolean;
  autocomplete?: string;
}

/** A Form a publish adds or changes, and what it collects (RFC-0053 §6, P7f-3). */
export interface FormCollect {
  nodeId: string;
  nodeKind: string;
  /** `<surface>:<component>`. */
  ref: string;
  purpose: string;
  fields: FormCollectField[];
}

const formsPath = (siteId: string) => `/api/sites/${encodeURIComponent(siteId)}/forms`;

export const formsApi = {
  /** 404 when the server has no reader forms. */
  settings: (siteId: string) =>
    request<{
      settings: FormSettings;
      secrets: {
        turnstile: FormSecretInfo | null;
        webhooks: Record<string, FormSecretInfo | null>;
      };
      canStoreSecrets: boolean;
    }>(`${formsPath(siteId)}/settings`),
  /** CAS on `rev` (0 before the first save); `purge` says whether the site's pages were purged. */
  updateSettings: (siteId: string, rev: number, patch: FormSettingsPatch) =>
    request<{ settings: FormSettings; purge: "none" | "everything" }>(
      `${formsPath(siteId)}/settings`,
      { method: "PUT", ...json({ rev, ...patch }) },
    ),
  /** A new signing secret for a webhook or sheet-script destination: shown this once. */
  rotateSecret: (siteId: string, destinationId: string) =>
    request<{ destinationId: string; secret: string }>(
      `${formsPath(siteId)}/destinations/${encodeURIComponent(destinationId)}/secret`,
      { method: "POST" },
    ),
  /** Write-only (503 `forms_key_missing` without `CLOUDHAL_FORMS_KEY`). */
  setTurnstileSecret: (siteId: string, value: string) =>
    request<{ name: string; updatedAt: string; updatedBy: string }>(
      `${formsPath(siteId)}/settings/secrets/turnstile`,
      { method: "PUT", ...json({ value }) },
    ),
  deleteTurnstileSecret: (siteId: string) =>
    request<{ name: string; deleted: boolean }>(`${formsPath(siteId)}/settings/secrets/turnstile`, {
      method: "DELETE",
    }),
  /** The Forms publishing `snapshotId` (else the current state) would add or change. */
  pending: (siteId: string, snapshotId?: string) =>
    request<{ forms: FormCollect[] }>(
      `/api/sites/${encodeURIComponent(siteId)}/pending/forms${query({ snapshotId })}`,
    ),
  /** **Send a test**: a sample document to every saved destination, or to one. */
  test: (siteId: string, destinationId?: string) =>
    request<{ results: FormDeliveryResult[] }>(`${formsPath(siteId)}/test`, {
      method: "POST",
      ...json(destinationId ? { destinationId } : {}),
    }),
};
