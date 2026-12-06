import { KEY_INFO } from "@cloudhal/comments";
import { describe, expect, it } from "vitest";
import {
  applyFormSettingsInput,
  defaultFormSettings,
  deriveFormKeys,
  FORM_KEY_INFO,
  FORM_SUBMISSION_ID,
  formKeyring,
  keysForVersion,
  maskValues,
  newSubmissionId,
  openValues,
  sealValues,
  subjectHmac,
  subjectHmacOf,
} from "../src/index.ts";
import { SAMPLE_VALUES, TEST_FORMS_KEY } from "../src/testing.ts";

describe("form keys", () => {
  it("refuses a short deployment secret", async () => {
    await expect(deriveFormKeys("too-short")).rejects.toThrow("at least 32");
  });

  it("uses info strings of their own, one per purpose", () => {
    const infos = Object.values(FORM_KEY_INFO);
    expect(new Set(infos).size).toBe(infos.length);
    for (const info of infos) {
      expect(info).toMatch(/^cloudhal\/forms\/[a-z]+\/v1$/);
      expect(Object.values(KEY_INFO)).not.toContain(info);
    }
  });

  it("builds a keyring with the previous key one version back", async () => {
    const ring = await formKeyring({ key: TEST_FORMS_KEY });
    expect(ring.version).toBe(1);
    expect(keysForVersion(ring, 1)).toBe(ring.keys);
    expect(keysForVersion(ring, 2)).toBeUndefined();
    const rotated = await formKeyring({
      key: TEST_FORMS_KEY,
      previous: "p".repeat(32),
      version: 3,
    });
    expect(rotated.previous?.version).toBe(2);
    await expect(formKeyring({ key: TEST_FORMS_KEY, previous: "p".repeat(32) })).rejects.toThrow(
      "version of 2",
    );
    await expect(
      formKeyring({ key: TEST_FORMS_KEY, previous: TEST_FORMS_KEY, version: 2 }),
    ).rejects.toThrow("current one");
    await expect(formKeyring({ key: TEST_FORMS_KEY, version: 0 })).rejects.toThrow();
  });
});

describe("sealed values", () => {
  it("open only for the site and submission they were sealed for", async () => {
    const ring = await formKeyring({ key: TEST_FORMS_KEY });
    const ids = { siteId: "site_abc12345", submissionId: newSubmissionId() };
    const sealed = await sealValues(ring.keys, ids, SAMPLE_VALUES);
    expect(sealed.ciphertext).not.toContain("Ada");
    expect(await openValues(ring, { ...ids, keyVersion: 1 }, sealed)).toEqual(SAMPLE_VALUES);
    await expect(
      openValues(ring, { ...ids, siteId: "site_other123", keyVersion: 1 }, sealed),
    ).rejects.toThrow();
    await expect(
      openValues(ring, { ...ids, submissionId: newSubmissionId(), keyVersion: 1 }, sealed),
    ).rejects.toThrow();
    const other = await formKeyring({ key: "q".repeat(32) });
    await expect(openValues(other, { ...ids, keyVersion: 1 }, sealed)).rejects.toThrow();
  });

  it("mask personal values and keep the rest", () => {
    const masked = maskValues(SAMPLE_VALUES, false);
    expect(masked.filter((v) => v.kind === "personal").every((v) => !("value" in v))).toBe(true);
    expect(masked.filter((v) => v.kind !== "personal")).toEqual(
      SAMPLE_VALUES.filter((v) => v.kind !== "personal"),
    );
    expect(maskValues(SAMPLE_VALUES, true)).toEqual(SAMPLE_VALUES);
  });

  it("hash the first email for data-subject lookups, case-insensitively", async () => {
    const { keys } = await formKeyring({ key: TEST_FORMS_KEY });
    const h = await subjectHmac(keys, SAMPLE_VALUES);
    expect(h).toBe(await subjectHmacOf(keys, " ada@example.COM "));
    expect(
      await subjectHmac(
        keys,
        SAMPLE_VALUES.filter((v) => v.kind !== "personal"),
      ),
    ).toBeNull();
  });

  it("make submission ids the contract accepts", () => {
    for (let i = 0; i < 50; i++) expect(newSubmissionId()).toMatch(FORM_SUBMISSION_ID);
  });
});

describe("form settings", () => {
  it("start off, with proof of work and no posts without script", () => {
    expect(defaultFormSettings("site_abc12345")).toMatchObject({
      enabled: false,
      protection: "pow",
      allowWithoutScript: false,
      retentionDays: 90,
    });
  });

  it("need a site key for Turnstile and keep notify's other half", () => {
    const d = defaultFormSettings("site_abc12345");
    const t = applyFormSettingsInput(d, { protection: "turnstile", turnstileSiteKey: "0x4AAAAA" });
    expect(t.protection).toBe("turnstile");
    expect(() => applyFormSettingsInput(t, { turnstileSiteKey: null })).toThrow("site key");
    const n = applyFormSettingsInput(d, { notify: { includeValues: true } });
    expect(n.notify).toEqual({ members: [], includeValues: true });
  });
});
