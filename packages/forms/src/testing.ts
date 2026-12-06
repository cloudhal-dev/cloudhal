/**
 * `@cloudhal/forms/testing` — the conformance suite of `SqlFormStore` (RFC-0053 §4), run on
 * better-sqlite3 and on D1 (Miniflare) by this package, and by anyone with another `SqlDriver`.
 *
 * It pins: settings defaults and CAS, sealed secrets, the one-batch insert guarded on the month's
 * salt, single-use challenges, site isolation (a row read for another site neither matches nor
 * opens), masking of personal values, the contract check before every write, status CAS, paging,
 * and the counts agents see.
 */

import { randomSalt } from "@cloudhal/comments";
import { type CountingDriver, countingDriver } from "@cloudhal/comments/testing";
import { type FormSubmission, isValid } from "@cloudhal/core-contracts";
import type { SqlDriver } from "@cloudhal/storage";
import { beforeEach, describe, expect, it } from "vitest";
import { FormConflictError, FormInputError, FormKeyError, FormSettingsError } from "./errors.ts";
import { type FormKeyring, formKeyring } from "./keys.ts";
import { newSubmissionId, type PreparedFormSubmission, utcMonth } from "./model.ts";
import { SqlFormStore } from "./sql/store.ts";
import type { StoredFormValue } from "./values.ts";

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

export const SAMPLE_VALUES: readonly StoredFormValue[] = [
  { kind: "text", name: "full_name", label: "Your name", value: "Ada Example" },
  { kind: "personal", name: "email", label: "Email", type: "email", value: "Ada@Example.com" },
  { kind: "personal", name: "phone", label: "Phone", type: "tel", value: "+90 555 000 00 00" },
  { kind: "text", name: "message", label: "Message", value: "Hello\nthere" },
  { kind: "choices", name: "topics", label: "Topics", values: ["design"] },
  { kind: "number", name: "budget", label: "Budget", value: 1250.5 },
  { kind: "date", name: "start", label: "Start", value: "2027-01-15" },
  { kind: "flag", name: "agree", label: "Agree", value: true },
];

interface Ctx {
  sql: CountingDriver;
  store: SqlFormStore;
  ring: FormKeyring;
  clock: { now: Date };
}

async function context(factory: FormStoreFactory): Promise<Ctx> {
  const sql = countingDriver(await factory.create());
  const clock = { now: T0 };
  const ring = await formKeyring({ key: TEST_FORMS_KEY });
  return {
    sql,
    store: new SqlFormStore(sql, { keyring: ring, now: () => clock.now }),
    ring,
    clock,
  };
}

let seq = 0;
function prepared(over: Partial<PreparedFormSubmission> = {}): PreparedFormSubmission {
  seq++;
  return {
    id: newSubmissionId(),
    form: FORM,
    snapshotId: "snap_forms0001",
    purpose: "contact",
    locale: "en",
    status: "new",
    labels: [],
    values: SAMPLE_VALUES,
    consent: { version: 1, given: true },
    proof: "pow",
    ipHmac: "ab".repeat(16),
    challengeId: `chl_${seq.toString().padStart(8, "0")}`,
    createdAt: new Date(T0.getTime() + seq * 1000).toISOString(),
    ...over,
  };
}

function expectContract(record: FormSubmission | null): asserts record is FormSubmission {
  expect(record).not.toBeNull();
  expect(isValid("form-submission", record)).toBe(true);
}

function describeSettings(name: string, factory: FormStoreFactory) {
  describe(`${name}: settings and secrets`, () => {
    let ctx: Ctx;
    beforeEach(async () => {
      ctx = await context(factory);
    });

    it("answers the defaults while no row is stored: forms off", async () => {
      const s = await ctx.store.settings(SITE);
      expect(s).toMatchObject({ enabled: false, protection: "pow", allowWithoutScript: false });
      expect(s).toMatchObject({ dailyCap: 500, retentionDays: 90, rev: 0, updatedAt: null });
    });

    it("writes with CAS on rev, one statement each", async () => {
      const first = await ctx.store.putSettings(SITE, { enabled: true }, 0, "usr_owner");
      expect(first.after).toMatchObject({ enabled: true, rev: 1, updatedBy: "usr_owner" });
      expect(ctx.sql.batches).toHaveLength(1);
      await expect(ctx.store.putSettings(SITE, { dailyCap: 10 }, 0, "usr_x")).rejects.toThrow(
        FormConflictError,
      );
      const second = await ctx.store.putSettings(
        SITE,
        { blockedWords: ["Casino", "casino", "loan offer"], notify: { members: ["usr_a"] } },
        1,
        "usr_owner",
      );
      expect(second.after.blockedWords).toEqual(["Casino", "loan offer"]);
      expect(await ctx.store.settings(SITE)).toMatchObject({
        enabled: true,
        rev: 2,
        notify: { members: ["usr_a"], includeValues: false },
      });
      expect((await ctx.store.settings(OTHER)).enabled).toBe(false);
    });

    it("refuses values outside the allowed set", async () => {
      const bad = [
        { retentionDays: 731 },
        { retentionDays: 0 },
        { dailyCap: 1.5 },
        { protection: "turnstile" },
        { turnstileSiteKey: "not a key" },
        { notify: { members: ["a b"] } },
        { notify: { cc: [] } },
        { website: true },
      ];
      for (const input of bad)
        await expect(
          ctx.store.putSettings(SITE, input as never, 0, "usr_owner"),
          JSON.stringify(input),
        ).rejects.toThrow(FormSettingsError);
    });

    it("keeps secrets sealed per site and name", async () => {
      await ctx.store.putSecret(SITE, "turnstile", "0x4AAA-secret", "usr_owner");
      expect(await ctx.store.readSecret(SITE, "turnstile")).toBe("0x4AAA-secret");
      expect(await ctx.store.readSecret(OTHER, "turnstile")).toBeNull();
      const row = await ctx.sql.get<{ ciphertext: string }>(
        "SELECT ciphertext FROM form_secrets WHERE site_id = ?",
        [SITE],
      );
      expect(row?.ciphertext).not.toContain("secret");
      expect(await ctx.store.secretInfo(SITE, "turnstile")).toMatchObject({
        updatedBy: "usr_owner",
      });
      expect(await ctx.store.deleteSecret(SITE, "turnstile")).toBe(true);
      expect(await ctx.store.readSecret(SITE, "turnstile")).toBeNull();
      await expect(ctx.store.putSecret(SITE, "Bad Name", "x", "usr_owner")).rejects.toThrow(
        FormInputError,
      );
    });
  });
}

function describeInsert(name: string, factory: FormStoreFactory) {
  describe(`${name}: insert`, () => {
    let ctx: Ctx;
    beforeEach(async () => {
      ctx = await context(factory);
    });

    it("stores one sealed row and reads it back as the contract record", async () => {
      const p = prepared();
      expect(await ctx.store.insert(SITE, p)).toEqual({ id: p.id });
      expect(ctx.sql.batches).toHaveLength(1);
      const row = await ctx.sql.get<Record<string, unknown>>(
        "SELECT * FROM form_submissions WHERE id = ?",
        [p.id],
      );
      const stored = JSON.stringify(row);
      // canaries base64url and hex cannot hold (a space, ".", "@" or "+"), so random
      // ciphertext, hashes and HMACs never match by chance
      for (const secret of ["Ada Example", "Example.com", "+90 555", "1250.5", "Hello\\n"])
        expect(stored, secret).not.toContain(secret);
      expect(JSON.parse(String(row?.field_names))).toEqual(SAMPLE_VALUES.map((v) => v.name));
      expect(row?.subject_hmac).toMatch(/^[0-9a-f]{64}$/);
      expect(row?.key_version).toBe(1);
      const full = await ctx.store.get(SITE, p.id, { personal: true });
      expectContract(full);
      expect(full.values).toEqual(SAMPLE_VALUES);
      expect(full).toMatchObject({ status: "new", rev: 1, consent: { version: 1, given: true } });
    });

    it("masks personal values unless the reader may see them", async () => {
      const p = prepared();
      await ctx.store.insert(SITE, p);
      const masked = await ctx.store.get(SITE, p.id);
      expectContract(masked);
      expect(masked.values[1]).toEqual({
        kind: "personal",
        name: "email",
        label: "Email",
        type: "email",
      });
      expect(masked.values[2]).not.toHaveProperty("value");
      expect(masked.values[0]).toEqual(SAMPLE_VALUES[0]);
      expect(JSON.stringify(masked)).not.toContain("Example.com");
    });

    it("refuses a record outside the contract and writes nothing", async () => {
      const long = prepared({
        values: [{ kind: "text", name: "message", label: "Message", value: "x".repeat(5001) }],
      });
      await expect(ctx.store.insert(SITE, long)).rejects.toThrow(FormInputError);
      const badName = prepared({
        values: [{ kind: "flag", name: "Website-URL", label: "W", value: true }],
      });
      await expect(ctx.store.insert(SITE, badName)).rejects.toThrow(FormInputError);
      await expect(ctx.store.insert(SITE, prepared({ id: "sub_1234567" }))).rejects.toThrow(
        FormInputError,
      );
      const error = await ctx.store.insert(SITE, long).catch((e: Error) => e.message);
      expect(error).not.toContain("xxxx");
      expect(ctx.sql.writes).toHaveLength(0);
    });

    it("makes a challenge single use: a replay writes nothing", async () => {
      const p = prepared();
      await ctx.store.insert(SITE, p);
      const replay = { ...prepared(), challengeId: p.challengeId };
      expect(await ctx.store.insert(SITE, replay)).toEqual({ duplicate: true });
      expect(await ctx.store.get(SITE, replay.id)).toBeNull();
      expect(await ctx.store.insert(SITE, prepared({ challengeId: null }))).toHaveProperty("id");
      expect(await ctx.store.insert(SITE, prepared({ challengeId: null }))).toHaveProperty("id");
    });

    it("stores this month's salt in the same batch and guards the row on it", async () => {
      const month = utcMonth(T0);
      const salt = randomSalt();
      const p = prepared({ newSalt: { month, salt } });
      expect(await ctx.store.insert(SITE, p)).toEqual({ id: p.id });
      expect(ctx.sql.batches.at(-1)).toHaveLength(2);
      expect(await ctx.store.readSalt(month)).toBe(salt);
      const lost = prepared({ newSalt: { month, salt: randomSalt() } });
      expect(await ctx.store.insert(SITE, lost)).toEqual({ saltConflict: true });
      expect(await ctx.store.get(SITE, lost.id)).toBeNull();
      expect(await ctx.store.readSalt(month)).toBe(salt);
    });

    it("keeps sites apart: another site's id neither matches nor opens", async () => {
      const p = prepared();
      await ctx.store.insert(SITE, p);
      expect(await ctx.store.get(OTHER, p.id)).toBeNull();
      expect((await ctx.store.list(OTHER)).items).toEqual([]);
      await ctx.sql.run("UPDATE form_submissions SET site_id = ? WHERE id = ?", [OTHER, p.id]);
      await expect(ctx.store.get(OTHER, p.id)).rejects.toThrow();
    });

    it("opens rows sealed under the previous key and refuses an unknown version", async () => {
      const old = await formKeyring({ key: OTHER_KEY });
      const oldStore = new SqlFormStore(ctx.sql, { keyring: old, now: () => ctx.clock.now });
      const p = prepared();
      await oldStore.insert(SITE, p);
      const rotated = await formKeyring({ key: TEST_FORMS_KEY, previous: OTHER_KEY, version: 2 });
      const store = new SqlFormStore(ctx.sql, { keyring: rotated });
      expect((await store.get(SITE, p.id, { personal: true }))?.values).toEqual(SAMPLE_VALUES);
      const q = prepared();
      await store.insert(SITE, q);
      expect(
        (
          await ctx.sql.get<{ key_version: number }>(
            "SELECT key_version FROM form_submissions WHERE id = ?",
            [q.id],
          )
        )?.key_version,
      ).toBe(2);
      await expect(ctx.store.get(SITE, q.id)).rejects.toThrow(FormKeyError);
    });
  });
}

function describeReads(name: string, factory: FormStoreFactory) {
  describe(`${name}: status, lists and counts`, () => {
    let ctx: Ctx;
    beforeEach(async () => {
      ctx = await context(factory);
    });

    it("changes status with CAS on rev and a new hash, one statement", async () => {
      const p = prepared();
      await ctx.store.insert(SITE, p);
      const before = await ctx.sql.get<{ hash: string }>(
        "SELECT hash FROM form_submissions WHERE id = ?",
        [p.id],
      );
      const writes = ctx.sql.writes.length;
      const read = await ctx.store.setStatus(SITE, { id: p.id, status: "read", rev: 1 });
      expectContract(read);
      expect(read).toMatchObject({ status: "read", rev: 2 });
      expect(ctx.sql.writes.length - writes).toBe(1);
      const after = await ctx.sql.get<{ hash: string }>(
        "SELECT hash FROM form_submissions WHERE id = ?",
        [p.id],
      );
      expect(after?.hash).not.toBe(before?.hash);
      await expect(
        ctx.store.setStatus(SITE, { id: p.id, status: "archived", rev: 1 }),
      ).rejects.toThrow(FormConflictError);
      await expect(ctx.store.setStatus(SITE, { id: p.id, status: "held", rev: 2 })).rejects.toThrow(
        FormInputError,
      );
      await expect(
        ctx.store.setStatus(OTHER, { id: p.id, status: "read", rev: 2 }),
      ).rejects.toThrow("not found");
    });

    it("lists newest first, filtered and paged by an opaque cursor", async () => {
      const ids: string[] = [];
      for (let i = 0; i < 5; i++) {
        const p = prepared(
          i === 2 ? { status: "held", proof: "no-script", labels: ["no-script"] } : {},
        );
        ids.push(p.id);
        await ctx.store.insert(SITE, p);
      }
      await ctx.store.insert(OTHER, prepared());
      const first = await ctx.store.list(SITE, { limit: 2 });
      expect(first.items.map((s) => s.id)).toEqual([ids[4], ids[3]]);
      const second = await ctx.store.list(SITE, { limit: 2, cursor: first.cursor });
      expect(second.items.map((s) => s.id)).toEqual([ids[2], ids[1]]);
      const third = await ctx.store.list(SITE, { limit: 2, cursor: second.cursor });
      expect(third.items.map((s) => s.id)).toEqual([ids[0]]);
      expect(third.cursor).toBeUndefined();
      const held = await ctx.store.list(SITE, { status: "held" });
      expect(held.items.map((s) => s.labels)).toEqual([["no-script"]]);
      for (const s of first.items) expectContract(s);
      expect(JSON.stringify(first)).not.toContain("Example.com");
      await expect(ctx.store.list(SITE, { cursor: "!!" })).rejects.toThrow(FormInputError);
      await expect(ctx.store.list(SITE, { limit: 101 })).rejects.toThrow(FormInputError);
      expect(
        (await ctx.store.list(SITE, { form: { ...FORM, componentId: "other" } })).items,
      ).toEqual([]);
    });

    it("counts per form, status and day, and for the caps", async () => {
      await ctx.store.insert(SITE, prepared());
      await ctx.store.insert(SITE, prepared());
      await ctx.store.insert(SITE, prepared({ status: "spam", labels: ["blocked-word"] }));
      await ctx.store.insert(SITE, prepared({ ipHmac: "cd".repeat(16) }));
      await ctx.store.insert(OTHER, prepared());
      expect(await ctx.store.counts(SITE)).toEqual([
        { form: FORM, status: "new", day: "2026-12-06", count: 3 },
        { form: FORM, status: "spam", day: "2026-12-06", count: 1 },
      ]);
      expect(await ctx.store.storedSince(SITE, T0.toISOString())).toBe(4);
      expect(
        await ctx.store.storedSince(SITE, T0.toISOString(), { ...FORM, componentId: "x" }),
      ).toBe(0);
      expect(await ctx.store.clientSince(SITE, "ab".repeat(16), T0.toISOString())).toBe(3);
      expect(await ctx.store.counts(SITE, { since: "2026-12-07" })).toEqual([]);
    });
  });
}

/** The conformance suite of `SqlFormStore` on one `SqlDriver`. */
export function describeFormStoreConformance(name: string, factory: FormStoreFactory): void {
  describeSettings(name, factory);
  describeInsert(name, factory);
  describeReads(name, factory);
}
