/**
 * Reader form settings on the admin Worker (RFC-0057 §3, §6): the API's and MCP's `FormsDeps` over
 * D1. Settings are always served (a person can prepare destinations before the key exists); the
 * secrets (Turnstile, webhook signing) are sealed only with `CLOUDHAL_FORMS_KEY`, the secret the
 * site Worker opens them with. A destination
 * never points back into this deployment: its own host and `workers.dev` are refused. A change
 * that alters how pages draw their Forms purges the site (`purgeSite`). **Send a test** posts
 * webhooks from here, through the same SSRF-checked `safePost` the site Worker uses.
 */
import type { FormsDeps } from "@cloudhal/api";
import { workersTransport } from "@cloudhal/core-ts/media";
import { formKeyring, webhookTransport } from "@cloudhal/forms";
import { SqlFormStore } from "@cloudhal/forms/sql";
import type { SqlDriver } from "@cloudhal/storage";

export interface FormsEnv {
  CLOUDHAL_FORMS_KEY?: string;
}

const usable = (k: string | undefined): k is string => typeof k === "string" && k.length >= 32;

export async function adminForms(
  env: FormsEnv,
  sql: SqlDriver,
  o: {
    readonly ownHosts: readonly string[];
    readonly purgeSite?: ((siteId: string) => Promise<void>) | undefined;
  },
): Promise<FormsDeps> {
  const key = env.CLOUDHAL_FORMS_KEY;
  const keyring = usable(key) ? await formKeyring({ key }) : undefined;
  return {
    store: new SqlFormStore(sql, {
      ...(keyring ? { keyring } : {}),
      destinations: { ownHosts: [...o.ownHosts, "workers.dev"] },
    }),
    secrets: Boolean(keyring),
    // Send a test: webhooks from here (mail and service bindings are the site Worker's, #513)
    transports: {
      webhook: webhookTransport(workersTransport(), {
        blockedHosts: [...o.ownHosts, "*.workers.dev"],
      }),
    },
    ...(o.purgeSite ? { purgeSite: o.purgeSite } : {}),
  };
}
