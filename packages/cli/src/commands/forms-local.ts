/**
 * Reader forms for `cloudhal studio` and `cloudhal mcp` (RFC-0057): the project's SQLite store of
 * form settings and sealed secrets. The key is `CLOUDHAL_FORMS_KEY`, else the data directory's
 * `forms.key` (Studio creates it, 256 random bits, owner-only, as `cloudhal dev` does for
 * comments). Settings need no key; without one the secret routes answer 503 `forms_key_missing`.
 * Posts are never stored, here or anywhere (RFC-0057 invariant 1).
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { MIN_SECRET_LENGTH, randomBytes, toBase64Url } from "@cloudhal/comments";
import { formKeyring } from "@cloudhal/forms";
import { SqlFormStore } from "@cloudhal/forms/sql";
import type { SqlDriver } from "@cloudhal/storage";

/** The data directory's key file. */
export const LOCAL_FORMS_KEY_FILE = "forms.key";

const usable = (k: unknown): k is string => typeof k === "string" && k.length >= MIN_SECRET_LENGTH;

/** `CLOUDHAL_FORMS_KEY`, else `<dataDir>/forms.key`; with `create`, a missing file is made. */
export async function localFormsKey(
  dataDir: string,
  o: { create?: boolean; env?: Record<string, string | undefined> } = {},
): Promise<string | undefined> {
  const env = o.env ?? process.env;
  if (usable(env.CLOUDHAL_FORMS_KEY)) return env.CLOUDHAL_FORMS_KEY;
  const file = path.join(dataDir, LOCAL_FORMS_KEY_FILE);
  const stored = await readFile(file, "utf8").then(
    (s) => s.trim(),
    () => undefined,
  );
  if (usable(stored)) return stored;
  if (!o.create) return undefined;
  const fresh = toBase64Url(randomBytes(32));
  await writeFile(file, `${fresh}\n`, { mode: 0o600 });
  return fresh;
}

/** Studio's forms: settings and, with a key, sealed secrets. */
export async function localForms(
  sql: SqlDriver,
  dataDir: string,
  env: Record<string, string | undefined> = process.env,
): Promise<{ store: SqlFormStore; secrets: boolean }> {
  const key = await localFormsKey(dataDir, { create: true, env });
  const keyring = key ? await formKeyring({ key }) : undefined;
  return { store: new SqlFormStore(sql, keyring ? { keyring } : {}), secrets: Boolean(keyring) };
}
