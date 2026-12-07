/**
 * RFC-0057 P7d-3: the admin Worker always serves form settings; it seals secrets only with a
 * usable `CLOUDHAL_FORMS_KEY`, and passes the site purge through. #546: after a key rotation it
 * opens secrets of the previous key, and the hourly `forms.reseal` job seals them again.
 */
import { formKeyring } from "@cloudhal/forms";
import { SqlFormStore } from "@cloudhal/forms/sql";
import { TEST_FORMS_KEY } from "@cloudhal/forms/testing";
import { hourlyAt } from "@cloudhal/schedules";
import { migrate, migrations, type SqlDriver } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import { adminForms, formsResealJob } from "../src/forms.ts";

// adminForms builds the store without touching the database.
const sql = {} as SqlDriver;

describe("adminForms", () => {
  it("serves settings without a key, but seals secrets only with a usable one", async () => {
    for (const env of [{}, { CLOUDHAL_FORMS_KEY: "too-short" }]) {
      const deps = await adminForms(env, sql, { ownHosts: ["a.example"] });
      expect(deps.store).toBeInstanceOf(SqlFormStore);
      expect(deps.secrets).toBe(false);
      expect(deps.purgeSite).toBeUndefined();
    }
    const keyed = await adminForms({ CLOUDHAL_FORMS_KEY: TEST_FORMS_KEY }, sql, {
      ownHosts: ["a.example"],
    });
    expect(keyed.secrets).toBe(true);
  });

  it("passes the site purge through", async () => {
    const purged: string[] = [];
    const deps = await adminForms({}, sql, {
      ownHosts: [],
      purgeSite: async (id) => {
        purged.push(id);
      },
    });
    await deps.purgeSite?.("site_formsite01");
    expect(purged).toEqual(["site_formsite01"]);
  });
});

describe("a rotated forms key (#546)", () => {
  const NEW = `${TEST_FORMS_KEY}-rotated`;
  const rotated = {
    CLOUDHAL_FORMS_KEY: NEW,
    CLOUDHAL_FORMS_KEY_PREVIOUS: TEST_FORMS_KEY,
    CLOUDHAL_FORMS_KEY_VERSION: "2",
  };
  const opts = (log: string[]) => ({ next: hourlyAt(43), log: (l: string) => log.push(l) });

  it("runs the reseal job only while a previous key is set", () => {
    const db = {} as SqlDriver;
    expect(formsResealJob({ CLOUDHAL_FORMS_KEY: NEW }, db, opts([]))).toBeUndefined();
    expect(
      formsResealJob({ CLOUDHAL_FORMS_KEY_PREVIOUS: TEST_FORMS_KEY }, db, opts([])),
    ).toBeUndefined();
    expect(formsResealJob(rotated, db, opts([]))?.name).toBe("forms.reseal");
  });

  it("opens the previous key's secrets, then seals them under the new one", async () => {
    const db = await BetterSqlite3Driver.open(":memory:");
    await migrate(db, migrations);
    const before = new SqlFormStore(db, { keyring: await formKeyring({ key: TEST_FORMS_KEY }) });
    await before.putSecret("site_formsite01", "turnstile", "ts-secret", "usr_owner");
    const deps = await adminForms(rotated, db, { ownHosts: [] });
    expect(await deps.store.readSecret("site_formsite01", "turnstile")).toBe("ts-secret");
    const log: string[] = [];
    const job = formsResealJob(rotated, db, opts(log));
    await job?.run({ now: new Date() } as never);
    await job?.run({ now: new Date() } as never);
    expect(log).toEqual([
      "forms reseal: 1 secret(s) sealed again under key version 2, 0 already current, 0 unreadable",
      "forms reseal: 0 secret(s) sealed again under key version 2, 1 already current, 0 unreadable; CLOUDHAL_FORMS_KEY_PREVIOUS can be removed",
    ]);
    const after = await adminForms({ CLOUDHAL_FORMS_KEY: NEW }, db, { ownHosts: [] });
    expect(await after.store.readSecret("site_formsite01", "turnstile")).toBe("ts-secret");
    await db.close?.();
  });
});
