/**
 * RFC-0057 §8 (P8c): a newsletter signup stays inactive until the reader confirms it. The post
 * mails a sealed token and delivers nothing; `GET …/confirm` only asks; `POST …/confirm` delivers
 * once; a forged, foreign or expired token delivers nothing. Nothing is stored anywhere.
 */
import { CommentLimiter, issueChallenge, ReplayCache } from "@cloudhal/comments";
import type { FormSubmission, Page, Site, SurfaceSection } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import {
  CONFIRM_TTL_S,
  type ConfirmMail,
  defaultFormSettings,
  FORMS_CONFIRM_PATH,
  type FormDestination,
  type FormLogEvent,
  type FormPipelineDeps,
  FormSpecCache,
  formKeyring,
  handleFormConfirm,
  handleFormPost,
  openConfirmation,
  sealConfirmation,
} from "../src/index.ts";
import { TEST_FORMS_KEY } from "../src/testing.ts";
import { SITE, SNAPSHOT } from "./fixtures.ts";

const REF = { nodeId: "page_news00001", surfaceId: "sec_news000001", componentId: "f" };
const REF_STRING = "page_news00001:sec_news000001:f";
const HOOK: FormDestination = {
  id: "dst_0123456789AB",
  provider: "webhook",
  label: "List",
  forms: "all",
  url: "https://hooks.example.net/in",
};
const T0 = new Date("2026-12-07T10:00:00Z");

const section = {
  id: REF.surfaceId,
  kind: "surface",
  catalog: "blog@1",
  components: [
    {
      id: "f",
      component: "Form",
      props: { purpose: "newsletter", submitLabel: "Sign up", successMessage: "Almost there." },
      children: ["email", "name"],
    },
    {
      id: "email",
      component: "TextField",
      props: { label: "Email", name: "email", kind: "email", required: true },
    },
    { id: "name", component: "TextField", props: { label: "Name", name: "name" } },
  ],
} as unknown as SurfaceSection;

const page = {
  id: REF.nodeId,
  siteId: SITE,
  locale: "en",
  status: "published",
  title: "News",
  sections: [section],
} as unknown as Page;

async function setup() {
  const ring = await formKeyring({ key: TEST_FORMS_KEY });
  let now = new Date(T0.getTime() + 5_000);
  const mails: ConfirmMail[] = [];
  const sent: string[] = [];
  const log: FormLogEvent[] = [];
  const settings = { ...defaultFormSettings(SITE), enabled: true, destinations: [HOOK] };
  const cache = new FormSpecCache();
  const deps: FormPipelineDeps = {
    siteId: SITE,
    hosts: ["example.com"],
    clientAddress: "203.0.113.7",
    now: () => now,
    settings: async () => settings,
    keys: ring.keys,
    limiter: new CommentLimiter({ submissionsPerMinute: 10 }),
    replay: new ReplayCache(),
    resolve: (ref) =>
      cache.resolve(
        {
          siteId: SITE,
          snapshotId: SNAPSHOT,
          page: async (id) => (id === page.id ? page : undefined),
          entry: async () => undefined,
          site: async () =>
            ({
              forms: { notices: { newsletter: { version: 3, text: { en: "Monthly news." } } } },
            }) as unknown as Site,
          path: () => "/news",
        },
        ref,
      ),
    delivery: {
      transports: {
        webhook: async (_url, init) => {
          sent.push(String(init.body));
          return new Response("ok");
        },
      },
      secret: async () => "whsec_test",
    },
    confirm: { keyring: ring, mail: async (m) => void mails.push(m) },
    log: (e) => log.push(e),
  };
  const challenge = async () =>
    (
      await issueChallenge(ring.keys.pow, {
        siteId: SITE,
        target: REF_STRING,
        kind: "form",
        bits: 0,
        now: T0,
      })
    ).challenge;
  const at = (t: Date) => {
    now = t;
  };
  return { ring, deps, mails, sent, log, challenge, at };
}

const signup = (body: Record<string, unknown>) =>
  new Request("https://example.com/__cloudhal/forms", {
    method: "POST",
    headers: {
      host: "example.com",
      "sec-fetch-site": "same-origin",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });

const confirm = (token: string, method = "POST", headers: Record<string, string> = {}) =>
  method === "GET"
    ? new Request(`https://example.com${FORMS_CONFIRM_PATH}?t=${encodeURIComponent(token)}`)
    : new Request(`https://example.com${FORMS_CONFIRM_PATH}`, {
        method,
        headers: {
          host: "example.com",
          "sec-fetch-site": "same-origin",
          "content-type": "application/x-www-form-urlencoded",
          ...headers,
        },
        body: new URLSearchParams({ t: token }).toString(),
      });

describe("a newsletter signup", () => {
  it("stays inactive until the reader confirms it, then is delivered once", async () => {
    const { deps, mails, sent, log, challenge } = await setup();
    const outcome = await handleFormPost(
      signup({
        _form: REF_STRING,
        _challenge: await challenge(),
        _solution: "0",
        _consent: true,
        email: "ada@example.com",
        name: "Ada",
      }),
      deps,
    );
    expect(outcome).toMatchObject({ kind: "received", delivered: true });
    expect(sent).toEqual([]);
    expect(mails).toHaveLength(1);
    const token = mails[0]?.token as string;
    expect(mails[0]?.to).toBe("ada@example.com");
    // the token carries the answers sealed, never in the clear; "ada" alone may turn up by chance
    expect(token).not.toMatch(/ada(@|%40)/i);
    for (const part of token.split(".").slice(2))
      expect(atob(part.replaceAll("-", "+").replaceAll("_", "/"))).not.toMatch(/ada@/i);
    // a mail scanner fetching the link confirms nothing
    expect(await handleFormConfirm(confirm(token, "GET"), deps)).toMatchObject({ kind: "ask" });
    expect(sent).toEqual([]);
    // a cross-site POST is refused
    expect(
      await handleFormConfirm(confirm(token, "POST", { "sec-fetch-site": "cross-site" }), deps),
    ).toMatchObject({ kind: "error", status: 403 });
    expect(await handleFormConfirm(confirm(token), deps)).toMatchObject({ kind: "done" });
    expect(sent).toHaveLength(1);
    const doc = JSON.parse(sent[0] as string) as FormSubmission;
    expect(doc).toMatchObject({ purpose: "newsletter", consent: { version: 3, given: true } });
    expect(doc.values.map((v) => v.name)).toEqual(["email", "name"]);
    // pressing again shows "done" and delivers nothing more
    expect(await handleFormConfirm(confirm(token), deps)).toMatchObject({ kind: "done" });
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(log)).not.toContain("ada");
  });

  it("needs the consent box, and a runtime that can mail", async () => {
    const { deps, mails, challenge } = await setup();
    const body = async () => ({
      _form: REF_STRING,
      _challenge: await challenge(),
      _solution: "0",
      email: "ada@example.com",
    });
    expect(await handleFormPost(signup(await body()), deps)).toMatchObject({
      kind: "error",
      status: 400,
      fields: [{ name: "_consent", code: "required" }],
    });
    const { confirm: _c, ...noMail } = deps;
    expect(
      await handleFormPost(signup({ ...(await body()), _consent: "1" }), noMail),
    ).toMatchObject({ kind: "error", status: 503, error: "unavailable" });
    expect(mails).toEqual([]);
  });

  it("refuses a forged, foreign or expired token", async () => {
    const { ring, deps, sent, at } = await setup();
    const doc = {
      schemaVersion: 1,
      id: "fsub_NEWS00000001",
      siteId: SITE,
      form: REF,
      snapshotId: SNAPSHOT,
      purpose: "newsletter",
      values: [{ kind: "personal", name: "email", label: "Email", type: "email", value: "a@b.co" }],
      proof: "pow",
      createdAt: T0.toISOString(),
    } as FormSubmission;
    const token = await sealConfirmation(ring, doc, T0);
    expect(await openConfirmation(ring, SITE, token, T0)).toMatchObject({ ok: true });
    const parts = token.split(".");
    // change the first character of the ciphertext (to another one: it may already be "A")
    const first = parts[3]?.[0] === "A" ? "B" : "A";
    const flipped = [...parts.slice(0, 3), `${first}${parts[3]?.slice(1)}`, parts[4]].join(".");
    expect(await openConfirmation(ring, SITE, flipped, T0)).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(await openConfirmation(ring, "site_other00001", token, T0)).toMatchObject({
      ok: false,
    });
    const other = await formKeyring({ key: `${TEST_FORMS_KEY}-other` });
    expect(await openConfirmation(other, SITE, token, T0)).toMatchObject({ ok: false });
    expect(await openConfirmation(ring, SITE, "c1.1.x".repeat(5000), T0)).toMatchObject({
      ok: false,
    });
    at(new Date(T0.getTime() + CONFIRM_TTL_S * 1000));
    expect(await handleFormConfirm(confirm(token), deps)).toMatchObject({
      kind: "error",
      status: 410,
      error: "expired",
    });
    expect(sent).toEqual([]);
  });
});
