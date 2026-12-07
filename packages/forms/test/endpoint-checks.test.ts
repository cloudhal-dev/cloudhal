/**
 * RFC-0053 §2–§3 as amended by RFC-0057: the published page is the schema (`parseFormRef`,
 * `formSpecOf`, `resolveForm`), a post's answers are checked against it (`checkValues`), its body
 * is read with caps (`readFormBody`), and the delivered document passes the contract.
 */
import { MAX_FORM_FIELDS } from "@cloudhal/core-ts/surfaces";
import { describe, expect, it } from "vitest";
import {
  buildFormDocument,
  checkValues,
  cleanText,
  ENVELOPE_KEYS,
  FormSpecCache,
  formDomId,
  formSpecOf,
  isHttpsUrl,
  isPhone,
  MAX_FORM_KEYS,
  parseFormRef,
  readFormBody,
  resolveForm,
} from "../src/index.ts";
import { contactPage, contactSection, nodes, REF, REF_STRING, SITE } from "./fixtures.ts";

const post = (body: string, type = "application/x-www-form-urlencoded") =>
  new Request("https://example.com/__cloudhal/forms", {
    method: "POST",
    headers: { "content-type": type },
    body,
  });

describe("a form ref", () => {
  it("splits into its three parts", () => {
    expect(parseFormRef(REF_STRING)).toEqual(REF);
    expect(formDomId(REF)).toBe("ch-sec_contact001-f");
  });

  it("refuses anything else, quickly on long input", () => {
    for (const bad of [
      "",
      "page_contact01",
      "page_contact01:sec_contact001",
      "Page_x:sec:f",
      "page_contact01:sec_contact001:F",
      "page_contact01:sec_contact001:f:extra",
      42,
      null,
    ])
      expect(parseFormRef(bad)).toBeUndefined();
    const t = performance.now();
    expect(parseFormRef(`page_contact01:${":".repeat(100_000)}`)).toBeUndefined();
    expect(parseFormRef("a".repeat(100_000))).toBeUndefined();
    expect(performance.now() - t).toBeLessThan(50);
  });
});

describe("the Form's spec", () => {
  it("reads the Form's fields as published, in order", () => {
    const spec = formSpecOf(contactSection({ redirect: "/thanks" }), REF);
    expect(spec?.purpose).toBe("contact");
    expect(spec?.redirect).toBe("/thanks");
    expect(spec?.fields.map((f) => [f.name, f.kind, f.required])).toEqual([
      ["email", "email", true],
      ["message", "long", false],
      ["topics", "choices", false],
      ["size", "number", false],
      ["day", "date", false],
      ["call", "flag", false],
      ["site", "url", false],
    ]);
    expect(spec?.fields[2]?.options).toEqual(["sales", "help", "press"]);
  });

  it("is undefined for a component that is not a Form", () => {
    expect(formSpecOf(contactSection(), { ...REF, componentId: "email" })).toBeUndefined();
  });

  it("resolves only published Forms of this site", async () => {
    const found = await resolveForm(nodes(), REF);
    expect(found?.page).toEqual({ path: "/contact", title: "Contact" });
    expect(found?.locale).toBe("en");
    expect(await resolveForm(nodes(contactPage({ status: "draft" })), REF)).toBeNull();
    expect(await resolveForm(nodes(contactPage({ siteId: "site_other0001" })), REF)).toBeNull();
    expect(await resolveForm(nodes(), { ...REF, surfaceId: "sec_unknown01" })).toBeNull();
    expect(await resolveForm(nodes(), { ...REF, nodeId: "entry_nothing1" })).toBeNull();
  });

  it("memoises by snapshot and ref, and asks again after a failed read", async () => {
    const cache = new FormSpecCache(2);
    let reads = 0;
    const src = {
      ...nodes(),
      page: async () => {
        reads++;
        return contactPage();
      },
    };
    await cache.resolve(src, REF);
    await cache.resolve(src, REF);
    expect(reads).toBe(1);
    const failing = {
      ...nodes(),
      snapshotId: "snap_failing01",
      page: async () => Promise.reject(new Error("down")),
    };
    await expect(cache.resolve(failing, REF)).rejects.toThrow("down");
    await Promise.resolve();
    expect(cache.size).toBe(1);
  });
});

describe("a post's answers", () => {
  const spec = formSpecOf(contactSection(), REF);
  if (!spec) throw new Error("no spec");

  it("are cleaned and typed, with labels from the page", () => {
    const r = checkValues(spec, {
      email: " Ada@Example.com ",
      message: "Hi\r\nthere\u0007",
      topics: ["press", "sales"],
      size: "12",
      day: "2026-12-24",
      call: "on",
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.values).toEqual([
      { kind: "personal", type: "email", name: "email", label: "Email", value: "Ada@Example.com" },
      { kind: "text", name: "message", label: "Message", value: "Hi\nthere" },
      { kind: "choices", name: "topics", label: "Topics", values: ["sales", "press"] },
      { kind: "number", name: "size", label: "Team size", value: 12 },
      { kind: "date", name: "day", label: "Day", value: "2026-12-24" },
      { kind: "flag", name: "call", label: "Call me", value: true },
    ]);
    expect(r.text).toBe("Ada@Example.com\nHi\nthere");
  });

  it("name fields and codes, never values", () => {
    const r = checkValues(spec, {
      message: "x".repeat(5001),
      topics: ["nope"],
      size: "900",
      day: "2026-02-30",
      site: "http://example.com",
    });
    expect(r).toEqual({
      ok: false,
      fields: [
        { name: "email", code: "required" },
        { name: "message", code: "too_long" },
        { name: "topics", code: "not_an_option" },
        { name: "size", code: "out_of_range" },
        { name: "day", code: "invalid" },
        { name: "site", code: "invalid" },
      ],
    });
  });

  it("are checked in linear time on adversarial input", () => {
    const t = performance.now();
    const long = `${"a@".repeat(50_000)}.`;
    expect(checkValues(spec, { email: long }).ok).toBe(false);
    expect(isPhone(`${"+".repeat(100_000)}1`)).toBe(false);
    expect(isHttpsUrl(`https://${"a".repeat(100_000)}`)).toBe(false);
    expect(cleanText("\u0001".repeat(100_000), true)).toBe("");
    expect(checkValues(spec, { email: "a@b.co", size: `${"1".repeat(100_000)}` }).ok).toBe(false);
    expect(performance.now() - t).toBeLessThan(500);
  });

  it("checks phones and https URLs with loops", () => {
    expect(isPhone("+90 (212) 555-01.23")).toBe(true);
    expect(isPhone("12")).toBe(false);
    expect(isPhone("call me")).toBe(false);
    expect(isHttpsUrl("https://example.com/a")).toBe(true);
    expect(isHttpsUrl("https://user:pw@example.com/")).toBe(false);
  });
});

describe("a post's body", () => {
  it("keeps a repeated key as a list", async () => {
    const r = await readFormBody(post("_form=x&topics=sales&topics=help"));
    expect(r.ok && r.fields.topics).toEqual(["sales", "help"]);
  });

  it("refuses multipart, oversized bodies, too many keys and bad UTF-8", async () => {
    expect(await readFormBody(post("a=1", "multipart/form-data; boundary=x"))).toMatchObject({
      status: 415,
    });
    expect(await readFormBody(post(`a=${"x".repeat(70_000)}`))).toMatchObject({ status: 413 });
    expect(await readFormBody(post(`a=${"x".repeat(17_000)}`))).toMatchObject({ status: 413 });
    // 30 fields, every envelope key (RFC-0056 §3's `_agent` and `_consent` included) and the trap
    expect(MAX_FORM_KEYS).toBe(MAX_FORM_FIELDS + ENVELOPE_KEYS.length);
    const full = [
      ...Array.from({ length: MAX_FORM_FIELDS }, (_, i) => `f${i}=1`),
      ...ENVELOPE_KEYS.map((k) => `${k}=1`),
    ].join("&");
    expect((await readFormBody(post(full))).ok).toBe(true);
    const keys = Array.from({ length: MAX_FORM_KEYS + 1 }, (_, i) => `k${i}=1`).join("&");
    expect(await readFormBody(post(keys))).toMatchObject({ status: 400 });
    const bad = new Request("https://example.com/", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: new Uint8Array([0x7b, 0xff, 0x7d]),
    });
    expect(await readFormBody(bad)).toMatchObject({ status: 400 });
  });

  it("takes a JSON object of strings, numbers, booleans and string lists only", async () => {
    const ok = await readFormBody(post('{"a":"x","b":[ "y" ],"c":true,"d":2}', "application/json"));
    expect(ok.ok).toBe(true);
    for (const bad of ['["x"]', '{"a":{"b":1}}', '{"a":[1]}', "null"])
      expect((await readFormBody(post(bad, "application/json"))).ok).toBe(false);
  });
});

describe("the delivered document", () => {
  it("passes the contract and carries no address or challenge", async () => {
    const resolved = await resolveForm(nodes(), REF);
    if (!resolved) throw new Error("no form");
    const doc = buildFormDocument({
      id: "fsub_ABCDEFGHIJKLMNOPQRST",
      siteId: SITE,
      resolved,
      values: [{ kind: "text", name: "message", label: "Message", value: "Hi" }],
      proof: "pow",
      labels: ["links", "links"],
      now: new Date("2026-12-07T10:00:00Z"),
    });
    expect(doc).toMatchObject({
      schemaVersion: 1,
      form: REF,
      purpose: "contact",
      locale: "en",
      labels: ["links"],
      page: { path: "/contact", title: "Contact" },
    });
    expect(Object.keys(doc ?? {}).sort()).not.toContain("ip");
    expect(doc).not.toHaveProperty("consent");
  });

  it("names the version of the notice the published site shows for its purpose (RFC-0053 §7)", async () => {
    const site = {
      forms: { notices: { contact: { version: 4, text: { en: "We answer and delete it." } } } },
    };
    const withSite = { ...nodes(), site: async () => site as never };
    const resolved = await resolveForm(withSite, REF);
    expect(resolved?.notice).toBe(4);
    if (!resolved) throw new Error("no form");
    const doc = buildFormDocument({
      id: "fsub_ABCDEFGHIJKLMNOPQRST",
      siteId: SITE,
      resolved,
      values: [{ kind: "text", name: "message", label: "Message", value: "Hi" }],
      proof: "pow",
      now: new Date("2026-12-07T10:00:00Z"),
    });
    expect(doc?.consent).toEqual({ version: 4, given: false });
    // another purpose's notice is not this Form's
    const other = {
      ...nodes(),
      site: async () => ({ forms: { notices: { quote: site.forms.notices.contact } } }) as never,
    };
    expect((await resolveForm(other, REF))?.notice).toBeUndefined();
  });
});
