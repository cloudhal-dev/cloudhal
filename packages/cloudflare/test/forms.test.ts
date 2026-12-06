/**
 * RFC-0057 P7d-3: the admin Worker always serves form settings; it seals secrets only with a
 * usable `CLOUDHAL_FORMS_KEY`, and passes the site purge through.
 */
import { SqlFormStore } from "@cloudhal/forms/sql";
import { TEST_FORMS_KEY } from "@cloudhal/forms/testing";
import type { SqlDriver } from "@cloudhal/storage";
import { describe, expect, it } from "vitest";
import { adminForms } from "../src/forms.ts";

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
