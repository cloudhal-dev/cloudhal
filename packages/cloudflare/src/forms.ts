/**
 * Reader form settings on the admin Worker (RFC-0057 §3, §6): the API's and MCP's `FormsDeps` over
 * D1. Settings are always served (a person can prepare destinations before the key exists); the
 * secrets (Turnstile, webhook signing) are sealed only with `CLOUDHAL_FORMS_KEY`, the secret the
 * site Worker opens them with. A destination
 * never points back into this deployment: its own host and `workers.dev` are refused. A change
 * that alters how pages draw their Forms purges the site (`purgeSite`). **Send a test** posts
 * webhooks from here, through the same SSRF-checked `safePost` the site Worker uses.
 *
 * #546, key rotation: with `CLOUDHAL_FORMS_KEY_PREVIOUS` (and `CLOUDHAL_FORMS_KEY_VERSION`) set,
 * secrets sealed under the previous key still open, and the hourly `forms.reseal` job seals them
 * again under the current one; once it logs nothing left, the previous key can be removed.
 */
import type { FormsDeps } from "@cloudhal/api";
import { workersTransport } from "@cloudhal/core-ts/media";
import { type FormsKeyEnv, formKeyring, keyringInputOf, webhookTransport } from "@cloudhal/forms";
import { SqlFormStore } from "@cloudhal/forms/sql";
import type { SystemJobDefinition } from "@cloudhal/schedules";
import type { SqlDriver } from "@cloudhal/storage";

export interface FormsEnv extends FormsKeyEnv {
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
  // a wrong rotation setting (#546) turns secrets off here, never every admin request
  const keyring = usable(key)
    ? await formKeyring(keyringInputOf(key, env)).catch(() => undefined)
    : undefined;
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

/**
 * #546: after a rotation, every hour at :43, seals the secrets only the previous key opens under
 * the current one. Only while `CLOUDHAL_FORMS_KEY_PREVIOUS` is set; it logs what is left.
 */
export function formsResealJob(
  env: FormsEnv,
  sql: SqlDriver,
  o: { next: SystemJobDefinition["next"]; log: (line: string) => void },
): SystemJobDefinition | undefined {
  const key = env.CLOUDHAL_FORMS_KEY;
  if (!usable(key) || !env.CLOUDHAL_FORMS_KEY_PREVIOUS?.trim()) return undefined;
  return {
    name: "forms.reseal",
    cost: 3,
    next: o.next,
    async run() {
      const keyring = await formKeyring(keyringInputOf(key, env));
      const r = await new SqlFormStore(sql, { keyring }).resealSecrets();
      o.log(
        `forms reseal: ${r.resealed} secret(s) sealed again under key version ${keyring.version}, ${r.current} already current, ${r.unreadable} unreadable${r.resealed + r.unreadable === 0 ? "; CLOUDHAL_FORMS_KEY_PREVIOUS can be removed" : ""}`,
      );
    },
  };
}
