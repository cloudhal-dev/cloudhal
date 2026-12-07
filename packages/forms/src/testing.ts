/**
 * `@cloudhal/forms/testing` — the conformance suite of `SqlFormStore` (RFC-0057 §3), run on
 * better-sqlite3 and on D1 (Miniflare) by this package, and by anyone with another `SqlDriver`.
 *
 * It pins: settings defaults and CAS, destinations checked on write and read back as written,
 * sealed secrets per site and name, webhook secrets shown once, secrets sealed before a key
 * rotation, and that the store has no table a submitted value could land in.
 */

import { type CountingDriver, countingDriver } from "@cloudhal/comments/testing";
import type { SqlDriver } from "@cloudhal/storage";
import { beforeEach, describe, expect, it } from "vitest";
import { webhookSecretName } from "./destinations.ts";
import {
  FormConflictError,
  FormInputError,
  FormNotFoundError,
  FormSettingsError,
} from "./errors.ts";
import { formKeyring } from "./keys.ts";
import { SqlFormStore } from "./sql/store.ts";

export const TEST_FORMS_KEY = "forms-conformance-key-not-a-secret-00000";
const OTHER_KEY = "forms-conformance-other-key-not-a-secret-0";

export interface FormStoreFactory {
  /** A fresh, migrated database. */
  create(): Promise<SqlDriver>;
}

const SITE = "site_forms0001";
const OTHER = "site_forms0002";
const T0 = new Date("2026-12-06T10:00:00.000Z");
const FORM = { nodeId: "page_forms0001", surfaceId: "sec_forms0001", componentId: "contact" };

/** Destinations of every provider, as a person enters them. */
export const SAMPLE_DESTINATIONS = [
  {
    id: "dst_0123456789AB",
    provider: "mailbox",
    label: "Front desk",
    forms: "all",
    to: ["Desk@Example.com", "desk@example.com"],
    replyTo: "email",
  },
  {
    id: "dst_0123456789AC",
    provider: "webhook",
    label: "Automation",
    forms: [FORM],
    url: "https://hooks.example.net/forms",
  },
  {
    id: "dst_0123456789AD",
    provider: "sheet-script",
    label: "Sheet",
    forms: [FORM],
    url: "https://script.google.com/macros/s/AKfycbx123/exec",
  },
  {
    id: "dst_0123456789AE",
    provider: "form-endpoint",
    label: "Form service",
    forms: "all",
    url: "https://formspree.io/f/abcdefgh",
  },
  {
    id: "dst_0123456789AF",
    provider: "worker",
    label: "Mail app",
    forms: "all",
    binding: "FORM_MAIL",
  },
] as const;

interface Ctx {
  sql: CountingDriver;
  store: SqlFormStore;
}

async function context(factory: FormStoreFactory): Promise<Ctx> {
  const sql = countingDriver(await factory.create());
  const keyring = await formKeyring({ key: TEST_FORMS_KEY });
  return {
    sql,
    store: new SqlFormStore(sql, {
      keyring,
      destinations: { ownHosts: ["cloudhal.example"] },
      now: () => T0,
    }),
  };
}

function describeSettings(name: string, factory: FormStoreFactory) {
  describe(`${name}: settings`, () => {
    let ctx: Ctx;
    beforeEach(async () => {
      ctx = await context(factory);
    });

    it("answers the defaults while no row is stored: forms off, nowhere to go", async () => {
      const s = await ctx.store.settings(SITE);
      expect(s).toMatchObject({ enabled: false, protection: "pow", allowWithoutScript: false });
      expect(s).toMatchObject({ destinations: [], rate: 5, rev: 0, updatedAt: null });
    });

    it("writes with CAS on rev, one statement each", async () => {
      const first = await ctx.store.putSettings(SITE, { enabled: true }, 0, "usr_owner");
      expect(first.after).toMatchObject({ enabled: true, rev: 1, updatedBy: "usr_owner" });
      expect(ctx.sql.writes).toHaveLength(1);
      await expect(ctx.store.putSettings(SITE, { rate: 10 }, 0, "usr_x")).rejects.toThrow(
        FormConflictError,
      );
      const second = await ctx.store.putSettings(
        SITE,
        { blockedWords: ["Casino", "casino", "loan offer"], rate: 10 },
        1,
        "usr_owner",
      );
      expect(second.after.blockedWords).toEqual(["Casino", "loan offer"]);
      expect(await ctx.store.settings(SITE)).toMatchObject({ enabled: true, rate: 10, rev: 2 });
      expect((await ctx.store.settings(OTHER)).enabled).toBe(false);
    });

    it("checks destinations on write and reads them back as written", async () => {
      const { after } = await ctx.store.putSettings(
        SITE,
        { destinations: SAMPLE_DESTINATIONS },
        0,
        "usr_owner",
      );
      expect(after.destinations).toHaveLength(5);
      expect(after.destinations[0]?.to).toEqual(["desk@example.com"]);
      expect((await ctx.store.settings(SITE)).destinations).toEqual(after.destinations);
      const added = await ctx.store.putSettings(
        SITE,
        {
          destinations: [
            ...after.destinations.slice(1),
            { provider: "webhook", label: "New", forms: "all", url: "https://new.example.org/" },
          ],
        },
        1,
        "usr_owner",
      );
      expect(added.after.destinations.at(-1)?.id).toMatch(/^dst_[0-9A-HJKMNP-TV-Z]{12}$/);
    });

    it("refuses values outside the allowed set and writes nothing", async () => {
      const hook = SAMPLE_DESTINATIONS[1];
      const bad = [
        { rate: 0 },
        { rate: 61 },
        { rate: 1.5 },
        { protection: "turnstile" },
        { turnstileSiteKey: "not a key" },
        { dailyCap: 10 },
        { notify: {} },
        { destinations: [...SAMPLE_DESTINATIONS, { ...hook, id: "dst_0123456789AG" }] },
        { destinations: [{ ...hook, url: "https://cloudhal.example/hook" }] },
        { destinations: [hook, hook] },
      ];
      for (const input of bad)
        await expect(
          ctx.store.putSettings(SITE, input as never, 0, "usr_owner"),
          JSON.stringify(input),
        ).rejects.toThrow(FormSettingsError);
      expect(ctx.sql.writes).toHaveLength(0);
    });
  });
}

function describeSecrets(name: string, factory: FormStoreFactory) {
  describe(`${name}: secrets`, () => {
    let ctx: Ctx;
    beforeEach(async () => {
      ctx = await context(factory);
    });

    it("keeps secrets sealed per site and name", async () => {
      const value = "0x4AAA turnstile.secret@value+";
      await ctx.store.putSecret(SITE, "turnstile", value, "usr_owner");
      expect(await ctx.store.readSecret(SITE, "turnstile")).toBe(value);
      expect(await ctx.store.readSecret(OTHER, "turnstile")).toBeNull();
      const row = await ctx.sql.get<Record<string, unknown>>(
        "SELECT * FROM form_secrets WHERE site_id = ?",
        [SITE],
      );
      // canaries base64url cannot hold (a space, ".", "@", "+"): ciphertext never matches by chance
      for (const part of ["0x4AAA ", "turnstile.secret", "@value+"])
        expect(JSON.stringify(row), part).not.toContain(part);
      expect(await ctx.store.secretInfo(SITE, "turnstile")).toMatchObject({
        updatedBy: "usr_owner",
      });
      await ctx.sql.run("UPDATE form_secrets SET site_id = ? WHERE site_id = ?", [OTHER, SITE]);
      await expect(ctx.store.readSecret(OTHER, "turnstile")).rejects.toThrow();
      expect(await ctx.store.deleteSecret(OTHER, "turnstile")).toBe(true);
      expect(await ctx.store.readSecret(OTHER, "turnstile")).toBeNull();
      for (const bad of ["Bad Name", "webhook:dst_1", "values", "webhook:"])
        await expect(ctx.store.putSecret(SITE, bad, "x", "usr_owner"), bad).rejects.toThrow(
          FormInputError,
        );
    });

    it("makes a webhook secret, shown once, per signed destination", async () => {
      await ctx.store.putSettings(SITE, { destinations: SAMPLE_DESTINATIONS }, 0, "usr_owner");
      const hook = SAMPLE_DESTINATIONS[1].id;
      const secret = await ctx.store.rotateWebhookSecret(SITE, hook, "usr_owner");
      expect(secret).toMatch(/^whsec_[0-9A-HJKMNP-TV-Z]{32}$/);
      expect(await ctx.store.readSecret(SITE, webhookSecretName(hook))).toBe(secret);
      const again = await ctx.store.rotateWebhookSecret(SITE, hook, "usr_owner");
      expect(again).not.toBe(secret);
      expect(await ctx.store.readSecret(SITE, webhookSecretName(hook))).toBe(again);
      await expect(
        ctx.store.rotateWebhookSecret(SITE, SAMPLE_DESTINATIONS[0].id, "usr_owner"),
      ).rejects.toThrow(FormInputError);
      await expect(ctx.store.rotateWebhookSecret(OTHER, hook, "usr_owner")).rejects.toThrow(
        FormNotFoundError,
      );
    });

    it("opens a secret sealed before a key rotation", async () => {
      const old = new SqlFormStore(ctx.sql, { keyring: await formKeyring({ key: OTHER_KEY }) });
      await old.putSecret(SITE, "turnstile", "before-rotation", "usr_owner");
      const rotated = new SqlFormStore(ctx.sql, {
        keyring: await formKeyring({ key: TEST_FORMS_KEY, previous: OTHER_KEY, version: 2 }),
      });
      expect(await rotated.readSecret(SITE, "turnstile")).toBe("before-rotation");
      await expect(ctx.store.readSecret(SITE, "turnstile")).rejects.toThrow();
    });

    it("seals secrets again under the current key, so the previous one can go (#546)", async () => {
      const old = new SqlFormStore(ctx.sql, { keyring: await formKeyring({ key: OTHER_KEY }) });
      await old.putSecret(SITE, "turnstile", "before-rotation", "usr_owner");
      await old.putSecret(OTHER, "turnstile", "other-site", "usr_owner");
      await ctx.store.putSecret(SITE, webhookSecretName(SAMPLE_DESTINATIONS[1].id), "new", "usr_b");
      const rotated = new SqlFormStore(ctx.sql, {
        keyring: await formKeyring({ key: TEST_FORMS_KEY, previous: OTHER_KEY, version: 2 }),
      });
      const before = await rotated.secretInfo(SITE, "turnstile");
      expect(await rotated.resealSecrets()).toEqual({ resealed: 2, current: 1, unreadable: 0 });
      expect(await rotated.resealSecrets()).toEqual({ resealed: 0, current: 3, unreadable: 0 });
      // the current key alone opens them now; nobody changed the values
      expect(await ctx.store.readSecret(SITE, "turnstile")).toBe("before-rotation");
      expect(await ctx.store.readSecret(OTHER, "turnstile")).toBe("other-site");
      expect(await rotated.secretInfo(SITE, "turnstile")).toEqual(before);
      // a secret no key of the ring opens stays as it is
      const lost = new SqlFormStore(ctx.sql, {
        keyring: await formKeyring({ key: `${OTHER_KEY}-third` }),
      });
      await lost.putSecret(SITE, "turnstile", "lost", "usr_owner");
      expect(await rotated.resealSecrets()).toEqual({ resealed: 0, current: 2, unreadable: 1 });
      expect(await lost.readSecret(SITE, "turnstile")).toBe("lost");
    });

    it("has no table a submitted value could land in", async () => {
      const tables = await ctx.sql.all<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'form%' ORDER BY name",
      );
      expect(tables.map((t) => t.name)).toEqual(["form_secrets", "form_settings"]);
    });
  });
}

/** The conformance suite of `SqlFormStore` on one `SqlDriver`. */
export function describeFormStoreConformance(name: string, factory: FormStoreFactory): void {
  describeSettings(name, factory);
  describeSecrets(name, factory);
}
