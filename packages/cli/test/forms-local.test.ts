/**
 * #546: `cloudhal studio`'s forms with a rotated key. `CLOUDHAL_FORMS_KEY_PREVIOUS` and
 * `CLOUDHAL_FORMS_KEY_VERSION` build the keyring, and Studio seals the stored secrets again under
 * the new key when it starts, so the previous key can go.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { formKeyring } from "@cloudhal/forms";
import { SqlFormStore } from "@cloudhal/forms/sql";
import { migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { localForms } from "../src/commands/forms-local.ts";

const OLD = "o".repeat(43);
const NEW = "n".repeat(43);
const dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

describe("localForms with a rotated key (#546)", () => {
  it("opens the previous key's secrets and seals them again on start", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "cloudhal-forms-local-"));
    dirs.push(dir);
    const sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    const before = new SqlFormStore(sql, { keyring: await formKeyring({ key: OLD }) });
    await before.putSecret("site_formsite01", "turnstile", "ts-secret", "usr_owner");
    const env = {
      CLOUDHAL_FORMS_KEY: NEW,
      CLOUDHAL_FORMS_KEY_PREVIOUS: OLD,
      CLOUDHAL_FORMS_KEY_VERSION: "2",
    };
    const rotated = await localForms(sql, dir, env);
    expect(rotated.secrets).toBe(true);
    // sealed again already: the new key alone opens it
    const after = await localForms(sql, dir, { CLOUDHAL_FORMS_KEY: NEW });
    expect(await after.store.readSecret("site_formsite01", "turnstile")).toBe("ts-secret");
    await expect(
      localForms(sql, dir, { CLOUDHAL_FORMS_KEY: NEW, CLOUDHAL_FORMS_KEY_PREVIOUS: OLD }),
    ).rejects.toThrow("needs a key version of 2 or more");
  });
});
