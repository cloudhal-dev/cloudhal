import { KEY_INFO } from "@cloudhal/comments";
import { type FormSubmission, isValid } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import {
  applyFormSettingsInput,
  checkDestination,
  checkDestinations,
  checkDestinationUrl,
  DESTINATION_ID,
  defaultFormSettings,
  deriveFormKeys,
  destinationsFor,
  FORM_KEY_INFO,
  FORM_PROVIDERS,
  FORM_SUBMISSION_ID,
  type FormDestination,
  FormSettingsError,
  formKeyring,
  isDelivered,
  keysForVersion,
  newDestinationId,
  newSubmissionId,
  SECRET_NAME,
  signDelivery,
  verifyDeliverySignature,
  webhookSecretName,
} from "../src/index.ts";
import { SAMPLE_DESTINATIONS, TEST_FORMS_KEY } from "../src/testing.ts";

const FORM = { nodeId: "page_forms0001", surfaceId: "sec_forms0001", componentId: "contact" };
const hook = (over: Record<string, unknown> = {}) => ({
  provider: "webhook",
  label: "Hook",
  forms: "all",
  url: "https://hooks.example.net/x",
  ...over,
});

describe("form keys", () => {
  it("refuses a short deployment secret", async () => {
    await expect(deriveFormKeys("too-short")).rejects.toThrow("at least 32");
  });

  it("has no key for sealing values: only pow, secrets, rl and webhook", async () => {
    expect(Object.keys(FORM_KEY_INFO)).toEqual(["pow", "secrets", "rateLimit", "webhook"]);
    expect(Object.keys(await deriveFormKeys(TEST_FORMS_KEY)).sort()).toEqual([
      "pow",
      "rateLimit",
      "secrets",
      "webhook",
    ]);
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

describe("ids", () => {
  it("make submission and destination ids their patterns accept", () => {
    for (let i = 0; i < 50; i++) {
      expect(newSubmissionId()).toMatch(FORM_SUBMISSION_ID);
      const d = newDestinationId();
      expect(d).toMatch(DESTINATION_ID);
      expect(webhookSecretName(d)).toMatch(SECRET_NAME);
    }
  });
});

describe("providers", () => {
  it("are presets over three transports", () => {
    const transports = new Set(Object.values(FORM_PROVIDERS).map((p) => p.transport));
    expect([...transports].sort()).toEqual(["email", "service", "webhook"]);
    expect(FORM_PROVIDERS["form-endpoint"]).toMatchObject({ body: "form", signed: false });
    expect(FORM_PROVIDERS["sheet-script"]).toMatchObject({
      signed: true,
      redirectIsDelivery: true,
    });
  });

  it("count 2xx as delivered, and 302 only for the Apps Script preset", () => {
    expect(isDelivered("webhook", 204)).toBe(true);
    expect(isDelivered("webhook", 302)).toBe(false);
    expect(isDelivered("sheet-script", 302)).toBe(true);
    expect(isDelivered("sheet-script", 301)).toBe(false);
    expect(isDelivered("form-endpoint", 500)).toBe(false);
  });
});

describe("destinations", () => {
  it("accept one of every provider, normalised", () => {
    const list = checkDestinations(SAMPLE_DESTINATIONS);
    expect(list.map((d) => d.provider)).toEqual([
      "mailbox",
      "webhook",
      "sheet-script",
      "form-endpoint",
      "worker",
    ]);
    expect(list[0]).toEqual({
      id: "dst_0123456789AB",
      provider: "mailbox",
      label: "Front desk",
      forms: "all",
      to: ["desk@example.com"],
      replyTo: "email",
    });
  });

  it("give a new destination an id", () => {
    expect(checkDestination(hook()).id).toMatch(DESTINATION_ID);
  });

  const refused: [string, Record<string, unknown>][] = [
    ["an unknown provider", hook({ provider: "slack" })],
    ["a prototype key as provider", hook({ provider: "constructor" })],
    ["an unknown field", hook({ secret: "x" })],
    ["a field the provider does not take", hook({ to: ["a@example.com"] })],
    ["an empty label", hook({ label: "  " })],
    ["a long label", hook({ label: "x".repeat(61) })],
    ["a bad id", hook({ id: "dst_lowercase000" })],
    ["no forms", hook({ forms: [] })],
    ["a bad form ref", hook({ forms: [{ ...FORM, nodeId: "x" }] })],
    ["a form ref with extra keys", hook({ forms: [{ ...FORM, x: 1 }] })],
    ["too many refs", hook({ forms: Array.from({ length: 51 }, () => FORM) })],
    ["a mailbox without recipients", { provider: "mailbox", label: "M", forms: "all", to: [] }],
    [
      "six recipients",
      {
        provider: "mailbox",
        label: "M",
        forms: "all",
        to: ["a", "b", "c", "d", "e", "f"].map((x) => `${x}@example.com`),
      },
    ],
    [
      "a recipient that is no address",
      { provider: "mailbox", label: "M", forms: "all", to: ["me"] },
    ],
    [
      "a recipient on a local host",
      { provider: "mailbox", label: "M", forms: "all", to: ["me@localhost"] },
    ],
    [
      "a Reply-To that is no field name",
      { provider: "mailbox", label: "M", forms: "all", to: ["a@example.com"], replyTo: "E-mail" },
    ],
    [
      "a worker binding outside FORM_*",
      { provider: "worker", label: "W", forms: "all", binding: "DB" },
    ],
  ];
  for (const [what, input] of refused)
    it(`refuse ${what}`, () => {
      expect(() => checkDestination(input)).toThrow(FormSettingsError);
    });

  it("refuse more than five, and repeated ids", () => {
    const six = Array.from({ length: 6 }, () => hook());
    expect(() => checkDestinations(six)).toThrow("at most 5");
    const one = hook({ id: "dst_0123456789AB" });
    expect(() => checkDestinations([one, one])).toThrow("unique");
  });

  it("pick the destinations of one form", () => {
    const list = checkDestinations(SAMPLE_DESTINATIONS);
    expect(destinationsFor(list, FORM)).toHaveLength(5);
    const other = { ...FORM, componentId: "other" };
    expect(destinationsFor(list, other).map((d) => d.provider)).toEqual([
      "mailbox",
      "form-endpoint",
      "worker",
    ]);
    expect(destinationsFor([], FORM)).toEqual([]);
  });
});

describe("destination URLs", () => {
  const spec = FORM_PROVIDERS.webhook;
  const refused = [
    "http://hooks.example.net/x",
    "https://user:pw@hooks.example.net/x",
    "https://hooks.example.net:8443/x",
    "https://hooks.example.net/x#frag",
    "https://127.0.0.1/x",
    "https://[::1]/x",
    "https://10.0.0.8/x",
    "https://localhost/x",
    "https://printer.local/x",
    "https://intranet/x",
    "https://svc.internal/x",
    "https://site.cloudhal.example/x",
    "https://cloudhal.example/x",
    "not a url",
    `https://hooks.example.net/${"x".repeat(2048)}`,
  ];
  for (const url of refused)
    it(`refuse ${url.slice(0, 60)}`, () => {
      expect(() => checkDestinationUrl(url, spec, { ownHosts: ["Cloudhal.example"] })).toThrow(
        FormSettingsError,
      );
    });

  it("accept a public https URL, port 443 written out or not", () => {
    expect(checkDestinationUrl("https://hooks.example.net:443/x?a=1", spec)).toBe(
      "https://hooks.example.net/x?a=1",
    );
    expect(checkDestinationUrl("https://Hooks.Example.NET/x", spec)).toBe(
      "https://hooks.example.net/x",
    );
  });

  it("hold the Apps Script and form-service presets to their hosts", () => {
    const sheet = FORM_PROVIDERS["sheet-script"];
    expect(() =>
      checkDestinationUrl("https://script.google.com/macros/s/AKfy/exec", sheet),
    ).not.toThrow();
    expect(() => checkDestinationUrl("https://example.com/macros/s/AKfy/exec", sheet)).toThrow();
    expect(() => checkDestinationUrl("https://script.google.com/home", sheet)).toThrow();
    const endpoint = FORM_PROVIDERS["form-endpoint"];
    expect(() => checkDestinationUrl("https://formspree.io/f/abc", endpoint)).not.toThrow();
    expect(() => checkDestinationUrl("https://evil.formspree.io.example/f", endpoint)).toThrow();
  });
});

describe("delivery signature", () => {
  const body = JSON.stringify({ id: "fsub_abcdefgh" });
  const now = new Date("2026-12-06T12:00:00Z");

  it("signs t and the body, and verifies within five minutes", async () => {
    const header = await signDelivery("whsec_test", body, now);
    expect(header).toMatch(/^t=1796558400,v1=[0-9a-f]{64}$/);
    const ok = { secret: "whsec_test", header, body, now };
    expect(await verifyDeliverySignature(ok)).toBe(true);
    expect(await verifyDeliverySignature({ ...ok, body: `${body} ` })).toBe(false);
    expect(await verifyDeliverySignature({ ...ok, secret: "whsec_other" })).toBe(false);
    const later = new Date(now.getTime() + 301_000);
    expect(await verifyDeliverySignature({ ...ok, now: later })).toBe(false);
    expect(await verifyDeliverySignature({ ...ok, header: null })).toBe(false);
    expect(await verifyDeliverySignature({ ...ok, header: `${header},v0=x` })).toBe(false);
  });
});

describe("form settings", () => {
  it("start off, with proof of work, no posts without script and nowhere to go", () => {
    expect(defaultFormSettings("site_abc12345")).toMatchObject({
      enabled: false,
      protection: "pow",
      allowWithoutScript: false,
      destinations: [],
      rate: 5,
    });
  });

  it("need a site key for Turnstile and keep destinations unless given", () => {
    const d = defaultFormSettings("site_abc12345");
    const t = applyFormSettingsInput(d, { protection: "turnstile", turnstileSiteKey: "0x4AAAAA" });
    expect(t.protection).toBe("turnstile");
    expect(() => applyFormSettingsInput(t, { turnstileSiteKey: null })).toThrow("site key");
    const withHook = applyFormSettingsInput(d, { destinations: [hook()] });
    expect(applyFormSettingsInput(withHook, { rate: 7 }).destinations).toEqual(
      withHook.destinations as FormDestination[],
    );
    expect(() =>
      applyFormSettingsInput(
        d,
        { destinations: [hook({ url: "https://own.example/x" })] },
        {
          ownHosts: ["own.example"],
        },
      ),
    ).toThrow(FormSettingsError);
  });
});

describe("the delivered document", () => {
  it("is the FormSubmission contract, with no inbox fields", () => {
    const doc: FormSubmission = {
      schemaVersion: 1,
      id: newSubmissionId(),
      siteId: "site_abc12345",
      form: FORM,
      snapshotId: "snap_abc12345",
      purpose: "contact",
      values: [
        { kind: "personal", name: "email", label: "Email", type: "email", value: "a@example.com" },
      ],
      proof: "pow",
      page: { path: "/contact", title: "Contact" },
      createdAt: "2026-12-06T12:00:00Z",
    };
    expect(isValid("form-submission", doc)).toBe(true);
    expect(isValid("form-submission", { ...doc, status: "new" })).toBe(false);
    expect(isValid("form-submission", { ...doc, rev: 1 })).toBe(false);
  });
});
