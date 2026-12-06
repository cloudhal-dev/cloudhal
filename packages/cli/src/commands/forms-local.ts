/**
 * Reader forms for `cloudhal studio` and `cloudhal mcp` (RFC-0057): the project's SQLite store of
 * form settings and sealed secrets. The key is `CLOUDHAL_FORMS_KEY`, else the data directory's
 * `forms.key` (Studio creates it, 256 random bits, owner-only, as `cloudhal dev` does for
 * comments). Settings need no key; without one the secret routes answer 503 `forms_key_missing`.
 * Posts are never stored, here or anywhere (RFC-0057 invariant 1).
 */
import { localFormsKey } from "@cloudhal/astro-renderer/forms-node";
import { nodeTransport } from "@cloudhal/core-ts/media-node";
import { type FormTransports, formKeyring, webhookTransport } from "@cloudhal/forms";
import { SqlFormStore } from "@cloudhal/forms/sql";
import type { SqlDriver } from "@cloudhal/storage";

// `cloudhal dev`'s forms middleware reads the same key file.
export { LOCAL_FORMS_KEY_FILE, localFormsKey } from "@cloudhal/astro-renderer/forms-node";

/** Studio's forms: settings and, with a key, sealed secrets. */
export async function localForms(
  sql: SqlDriver,
  dataDir: string,
  env: Record<string, string | undefined> = process.env,
): Promise<{ store: SqlFormStore; secrets: boolean; transports: FormTransports }> {
  const key = await localFormsKey(dataDir, { create: true, env });
  const keyring = key ? await formKeyring({ key }) : undefined;
  return {
    store: new SqlFormStore(sql, keyring ? { keyring } : {}),
    secrets: Boolean(keyring),
    // Send a test: webhooks through the pinning Node transport, as `cloudhal dev` posts them
    transports: { webhook: webhookTransport(nodeTransport()) },
  };
}
