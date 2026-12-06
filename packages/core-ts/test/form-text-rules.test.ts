/**
 * RFC-0053 §1 and §2 (stage A, P6a): the linear `email` scanner (equal to the regex it replaces,
 * linear on adversarial input, hard rule 13), the date functions `daysBetween` and `age`, the
 * reader-form deny-list, and the fold helpers' new home in core-ts.
 */
import type { SurfaceComponent } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import type { PropsIssue } from "../src/blocks.ts";
import { FORMAT_CHECKS, isDay } from "../src/prop-formats.ts";
import { ageOn, daysBetween, parseDay } from "../src/surfaces/bindings/dates.ts";
import { isSurfaceEmail } from "../src/surfaces/bindings/email.ts";
import { resolveValue } from "../src/surfaces/bindings/resolve.ts";
import { SURFACE_FUNCTIONS } from "../src/surfaces/bindings/values.ts";
import { checkChoices } from "../src/surfaces/checks/choices.ts";
import { checkFields } from "../src/surfaces/checks/fields.ts";
import {
  FORM_DENY_LIST_VERSION,
  FORM_DENY_WORDS,
  formSensitiveWord,
} from "../src/surfaces/checks/form-deny-list.ts";
import { foldForMatch, wordTokens } from "../src/text-fold.ts";

const OLD = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,63}$/;

describe("isSurfaceEmail (RFC-0053 §2, hard rule 13)", () => {
  it("accepts exactly what the old pattern accepted", () => {
    const parts = ["", "a", "ab", ".", "..", "a.b", "a.bc", "x".repeat(63), "x".repeat(64)];
    const cases: string[] = ["a@b.co", "a@b.c", "@b.co", "a@.co", "a@b.", "a b@c.co", "a@b@c.co"];
    for (const l of ["", "a", "x".repeat(64), "x".repeat(65), "a.b"])
      for (const d of parts) for (const t of parts) cases.push(`${l}@${d}.${t}`);
    cases.push(`a@${"b".repeat(255)}.co`, `a@${"b".repeat(256)}.co`, `a@b.${"c".repeat(64)}`);
    cases.push(`a@${"b".repeat(200)}.${"c".repeat(63)}`, "a@b.c o", "ä@ö.üü", "a@b..co");
    for (let n = 0; n < 2000; n++) {
      const chars = ["a", ".", "@", " ", "b"];
      let s = "";
      for (let i = 0; i < 1 + (n % 9); i++) s += chars[(n * 7 + i * 13) % chars.length];
      cases.push(s, `${s}@x.yz`, `a@${s}.co`);
    }
    for (const c of cases) expect(isSurfaceEmail(c), JSON.stringify(c)).toBe(OLD.test(c));
  });

  it("stays linear on 100k-character adversarial input", () => {
    const inputs = [`a@${".".repeat(100_000)}`, `${"a".repeat(100_000)}@b.co`, ".".repeat(100_000)];
    const start = performance.now();
    for (const s of inputs) expect(isSurfaceEmail(s)).toBe(false);
    expect(performance.now() - start).toBeLessThan(50);
  });

  it("is what the `email` function runs", () => {
    const call = (value: string) =>
      resolveValue({ call: "email", args: { value } }, {}, { locale: "en" });
    expect(call("reader@example.com")).toBe(true);
    expect(call("not-an-address")).toBe(false);
    // the old pattern took dots on both sides of the last one; so does the scanner
    expect(call(`a@${".".repeat(300)}`)).toBe(true);
  });
});

describe("daysBetween and age (RFC-0053 §1)", () => {
  it("reads YYYY-MM-DD and ISO date-times, never a day that doesn't exist", () => {
    expect(parseDay("2026-12-06")).toMatchObject({ y: 2026, m: 12, d: 6 });
    expect(parseDay("2026-12-06T23:59:00Z")).toMatchObject({ d: 6 });
    for (const bad of ["2026-02-30", "2026-13-01", "26-12-06", "2026-1-06", "2026-12-06x", "", 5])
      expect(parseDay(bad), String(bad)).toBeUndefined();
  });

  it("counts whole days and completed years", () => {
    expect(daysBetween("2026-01-01", "2026-12-06")).toBe(339);
    expect(daysBetween("2026-12-06", "2026-01-01")).toBe(-339);
    expect(daysBetween("2024-02-28", "2024-03-01")).toBe(2);
    expect(daysBetween("x", "2026-01-01")).toBe("");
    expect(ageOn("2000-12-06", "2026-12-06")).toBe(26);
    expect(ageOn("2000-12-07", "2026-12-06")).toBe(25);
    expect(ageOn("2000-02-29", "2026-02-28")).toBe(25);
    expect(ageOn("2000-02-29", "2026-03-01")).toBe(26);
    expect(ageOn("2027-01-01", "2026-12-06")).toBe("");
  });

  it("takes today from the caller when a date is missing", () => {
    const ctx = { locale: "en", today: "2026-12-06" };
    const r = (call: string, args: Record<string, unknown>) =>
      resolveValue({ call, args }, {}, ctx);
    expect(r("age", { birth: "1990-06-15" })).toBe(36);
    expect(r("daysBetween", { from: "2026-12-01" })).toBe(5);
    expect(r("daysBetween", { to: "2026-12-31" })).toBe(25);
    expect(r("age", { birth: { path: "/missing" } })).toBe("");
    expect(SURFACE_FUNCTIONS).toContain("daysBetween");
    expect(SURFACE_FUNCTIONS).toContain("age");
  });
});

describe("the reader-form deny-list (RFC-0053 §1 rule 4)", () => {
  it("finds credential and payment words in eight languages, folded", () => {
    const hits: Array<[string, string]> = [
      ["Your password", "password"],
      ["ŞİFRE", "şifre"],
      ["Şifreniz", "sifre"],
      ["Card Number", "card number"],
      ["Kart numarası", "kart numarası"],
      ["Bankkartenpasswort", "passw"],
      ["CVV2", "cvv"],
      ["IBAN-Nummer", "iban"],
      ["Mot de passe", "mot de passe"],
      ["Contraseña", "contraseña"],
      ["Número do cartão", "número do cartão"],
      ["Wachtwoord", "wachtwoord"],
      ["Giriş yap", "giriş yap"],
      ["Enter the one-time code", "one time code"],
      ["Your PIN", "pin"],
    ];
    for (const [text, word] of hits) expect(formSensitiveWord(text), text).toBe(word);
  });

  it("leaves ordinary form words alone, whole words only", () => {
    for (const text of [
      "Your name",
      "Email address",
      "Spinning class",
      "Message",
      "Postal code",
      "Company",
      "Tell us about your project",
      "Kartal'da buluşalım",
    ])
      expect(formSensitiveWord(text), text).toBeUndefined();
  });

  it("matches the documented false positive and stays linear", () => {
    expect(formSensitiveWord("PIN code")).toBe("pin");
    const long = `${"a ".repeat(50_000)}`;
    const start = performance.now();
    expect(formSensitiveWord(long)).toBeUndefined();
    expect(performance.now() - start).toBeLessThan(500);
    expect(FORM_DENY_LIST_VERSION).toBe(1);
    expect(new Set(FORM_DENY_WORDS).size).toBe(FORM_DENY_WORDS.length);
  });
});

describe("text-fold (moved from @cloudhal/comments)", () => {
  it("folds the Turkish i and drops format characters", () => {
    expect(foldForMatch("İSTANBUL")).toBe("istanbul");
    expect(wordTokens("fr​ee WordPress")).toEqual(["free", "wordpress"]);
  });
});

describe("the date prop format (RFC-0053 §1, DateField)", () => {
  it("is a day that exists, as exactly YYYY-MM-DD", () => {
    for (const v of ["2026-12-06", "2024-02-29", "1900-01-01"]) expect(isDay(v), v).toBe(true);
    for (const v of ["2026-02-30", "2025-02-29", "2026-13-01", "2026-12-6", "2026-12-06T10:00", ""])
      expect(isDay(v), v).toBe(false);
    expect(FORMAT_CHECKS.date?.[0]("2026-12-06")).toBe(true);
  });
});

describe("CheckboxGroup's rules (RFC-0053 §1)", () => {
  const group = (props: Record<string, unknown>) => {
    const issues: PropsIssue[] = [];
    checkChoices([{ id: "g", component: "CheckboxGroup", props } as SurfaceComponent], issues);
    return issues;
  };
  const options = [
    { value: "a", label: "A" },
    { value: "b", label: "B" },
    { value: "c", label: "C" },
  ];

  it("takes unique values and minItems ≤ maxItems ≤ the options", () => {
    expect(group({ options, minItems: 1, maxItems: 3 })).toEqual([]);
    expect(group({ options, minItems: 3 })).toEqual([]);
  });

  it("refuses a repeated value, too high a maxItems and a minItems above it", () => {
    expect(
      group({ options: [...options, { value: "a", label: "Again" }], maxItems: 5, minItems: 2 }),
    ).toEqual([
      { path: "/components/0/props/options/3/value", message: "unique among the options" },
      { path: "/components/0/props/maxItems", message: "at most the number of options (4)" },
    ]);
    expect(group({ options, minItems: 2, maxItems: 1 })).toEqual([
      { path: "/components/0/props/minItems", message: "at most maxItems (1)" },
    ]);
    expect(group({ options, minItems: 4 })).toEqual([
      { path: "/components/0/props/minItems", message: "at most the number of options (3)" },
    ]);
  });
});

describe("the field props every field gains (RFC-0053 §1, P6c)", () => {
  const field = (component: string, props: Record<string, unknown>) => {
    const issues: PropsIssue[] = [];
    checkFields([{ id: "f", component, props } as SurfaceComponent], issues);
    return issues;
  };

  it("keeps website for the honeypot and minLength at most maxLength", () => {
    expect(field("TextField", { name: "email", minLength: 2, maxLength: 80 })).toEqual([]);
    expect(field("Checkbox", { name: "website" })).toEqual([
      { path: "/components/0/props/name", message: "another name: website is reserved" },
    ]);
    expect(field("TextField", { minLength: 90, maxLength: 80 })).toEqual([
      { path: "/components/0/props/minLength", message: "at most maxLength (80)" },
    ]);
    expect(field("TextArea", { minLength: 5000 })).toEqual([]);
    // only fields: a Text named website is no field
    expect(field("Text", { name: "website" })).toEqual([]);
  });
});
