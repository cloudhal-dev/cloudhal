/**
 * RFC-0057 §5 on the site: `SiteForms` answers the form endpoints from the site's settings (a real
 * SQLite form store), resolves Forms in the published snapshot only, and delivers through the
 * runtime's transports. `formsOn` draws fields enabled only for a published route with a Form.
 */
import { issueChallenge } from "@cloudhal/comments";
import type { Page, Site } from "@cloudhal/core-contracts";
import { deriveFormKeys, type FormKeyring, formKeyring } from "@cloudhal/forms";
import { SqlFormStore } from "@cloudhal/forms/sql";
import { TEST_FORMS_KEY } from "@cloudhal/forms/testing";
import { migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import {
  FORMS_CHALLENGE_PATH,
  FORMS_PATH,
  SiteForms,
  type SiteFormsOptions,
} from "../src/forms.ts";
import type { ConfirmMessage } from "../src/forms-confirm.ts";
import { formsOn, formTools } from "../src/forms-view.ts";
import type { GraphSource } from "../src/source.ts";

const SITE_ID = "site_formsite01";
const REF = "page_contact01:sec_contact001:f";

const page = {
  id: "page_contact01",
  siteId: SITE_ID,
  locale: "en",
  status: "published",
  title: "Contact",
  path: "/contact",
  sections: [
    {
      id: "sec_contact001",
      kind: "surface",
      catalog: "blog@1",
      components: [
        { id: "root", component: "Stack", children: ["f"] },
        {
          id: "f",
          component: "Form",
          props: { purpose: "contact", submitLabel: "Send", successMessage: "Thanks." },
          children: ["msg"],
        },
        {
          id: "msg",
          component: "TextArea",
          props: { label: "Message", name: "message", required: true },
        },
      ],
    },
  ],
} as unknown as Page;

const news = {
  ...page,
  id: "page_news00001",
  title: "News",
  path: "/news",
  sections: [
    {
      id: "sec_news000001",
      kind: "surface",
      catalog: "blog@1",
      components: [
        {
          id: "f",
          component: "Form",
          props: { purpose: "newsletter", submitLabel: "Sign up", successMessage: "Almost." },
          children: ["email"],
        },
        {
          id: "email",
          component: "TextField",
          props: { label: "Email", name: "email", kind: "email", required: true },
        },
      ],
    },
  ],
} as unknown as Page;

const site = {
  id: SITE_ID,
  name: "News site",
  defaultLocale: "en",
  forms: { notices: { newsletter: { version: 1, text: { en: "Monthly news." } } } },
  publishedSnapshotId: "snap_formsite01",
  domains: [{ hostname: "example.com", primary: true }],
} as unknown as Site;

const source = {
  site: async () => site,
  pages: async () => [page, news],
  entryById: async () => undefined,
} as unknown as GraphSource;

async function setup(
  enabled = true,
  secret: string | undefined = TEST_FORMS_KEY,
  mails?: ConfirmMessage[],
  rotation?: SiteFormsOptions["rotation"],
) {
  const sql = await BetterSqlite3Driver.open(":memory:");
  await migrate(sql, migrations);
  const keyring = await formKeyring({ key: TEST_FORMS_KEY });
  const store = new SqlFormStore(sql, { keyring });
  await store.putSettings(
    SITE_ID,
    {
      enabled,
      allowWithoutScript: true,
      destinations: [
        {
          provider: "webhook",
          label: "Hook",
          forms: "all",
          url: "https://hooks.example.net/in",
        },
      ],
    },
    0,
    "usr_owner",
  );
  const [dst] = (await store.settings(SITE_ID)).destinations;
  await store.rotateWebhookSecret(SITE_ID, dst?.id ?? "", "usr_owner");
  const sent: { url: string; body: string }[] = [];
  const forms = new SiteForms({
    siteId: SITE_ID,
    secret,
    ...(rotation ? { rotation } : {}),
    store: async (_ring: FormKeyring) => store,
    site: async () => site,
    snapshot: async () => source,
    ...(mails ? { confirmMail: async (m: ConfirmMessage) => void mails.push(m) } : {}),
    transports: {
      webhook: async (url, init) => {
        sent.push({ url, body: String(init.body) });
        return new Response(null, { status: 204 });
      },
    },
  });
  return { forms, sent };
}

const post = (body: object) =>
  new Request(`https://example.com${FORMS_PATH}`, {
    method: "POST",
    headers: {
      host: "example.com",
      "sec-fetch-site": "same-origin",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });

describe("SiteForms", () => {
  it("delivers a post to the site's destination, signed, and stores nothing", async () => {
    const { forms, sent } = await setup();
    const res = await forms.handle(post({ _form: REF, message: "Hello" }), {
      clientAddress: "203.0.113.9",
    });
    expect(res?.status).toBe(201);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe("https://hooks.example.net/in");
    expect(JSON.parse(sent[0]?.body ?? "{}")).toMatchObject({
      siteId: SITE_ID,
      proof: "no-script",
      page: { path: "/contact", title: "Contact" },
      values: [{ kind: "text", name: "message", label: "Message", value: "Hello" }],
    });
  });

  it("answers 404 while forms are off or the deployment has no key", async () => {
    const off = await setup(false);
    expect((await off.forms.handle(post({ _form: REF, message: "x" })))?.status).toBe(404);
    const keyless = await setup(true, "too-short");
    expect((await keyless.forms.handle(post({ _form: REF, message: "x" })))?.status).toBe(404);
  });

  it("issues challenges for published Forms and ignores other paths", async () => {
    const { forms } = await setup();
    const res = await forms.handle(
      new Request(`https://example.com${FORMS_CHALLENGE_PATH}?form=${REF}`),
    );
    expect(res?.status).toBe(200);
    expect(await forms.handle(new Request("https://example.com/contact"))).toBeUndefined();
  });
});

describe("a rotated forms key (#546)", () => {
  it("takes a challenge issued under the previous key, and only with it", async () => {
    const { challenge } = await issueChallenge((await deriveFormKeys(TEST_FORMS_KEY)).pow, {
      siteId: SITE_ID,
      target: REF,
      kind: "form",
      bits: 0,
      now: new Date(Date.now() - 10_000),
    });
    const body = { _form: REF, _challenge: challenge, _solution: "0", message: "Hello" };
    const fresh = `${TEST_FORMS_KEY}-rotated`;
    const without = await setup(true, fresh);
    expect((await without.forms.handle(post(body)))?.status).toBe(201);
    expect(without.sent).toHaveLength(0); // read as forged: dropped like a bot
    const rotated = await setup(true, fresh, undefined, {
      CLOUDHAL_FORMS_KEY_PREVIOUS: TEST_FORMS_KEY,
      CLOUDHAL_FORMS_KEY_VERSION: "2",
    });
    expect((await rotated.forms.handle(post(body)))?.status).toBe(201);
    expect(rotated.sent).toHaveLength(1);
  });
});

describe("a newsletter signup on the site (RFC-0057 §8)", () => {
  it("mails the reader a link, asks on GET and delivers on POST", async () => {
    const mails: ConfirmMessage[] = [];
    const { forms, sent } = await setup(true, TEST_FORMS_KEY, mails);
    const signup = post({
      _form: "page_news00001:sec_news000001:f",
      _consent: "1",
      email: "ada@example.com",
    });
    expect((await forms.handle(signup, { clientAddress: "203.0.113.9" }))?.status).toBe(201);
    expect(sent).toEqual([]);
    expect(mails).toHaveLength(1);
    const mail = mails[0] as ConfirmMessage;
    expect(mail.to).toBe("ada@example.com");
    expect(mail.subject).toBe("Confirm your signup to News site");
    expect(mail.link.startsWith("https://example.com/__cloudhal/forms/confirm?t=c1.")).toBe(true);
    expect(mail.text).toContain(mail.link);
    expect(mail.text).not.toContain("ada@");
    const ask = await forms.handle(new Request(mail.link));
    expect(ask?.status).toBe(200);
    expect(ask?.headers.get("content-security-policy")).toContain("form-action 'self'");
    const html = (await ask?.text()) ?? "";
    expect(html).toContain("Press the button to confirm your signup to News site.");
    expect(sent).toEqual([]);
    const token = new URL(mail.link).searchParams.get("t") ?? "";
    const confirm = new Request("https://example.com/__cloudhal/forms/confirm", {
      method: "POST",
      headers: {
        host: "example.com",
        "sec-fetch-site": "same-origin",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ t: token }).toString(),
    });
    const done = await forms.handle(confirm, { clientAddress: "203.0.113.9" });
    expect(done?.status).toBe(200);
    expect(await done?.text()).toContain("Thanks, your signup is confirmed.");
    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0]?.body ?? "{}")).toMatchObject({
      purpose: "newsletter",
      consent: { version: 1, given: true },
    });
  });

  it("answers a newsletter post 503 where the runtime cannot mail", async () => {
    const { forms, sent } = await setup();
    const res = await forms.handle(
      post({ _form: "page_news00001:sec_news000001:f", _consent: "1", email: "a@b.co" }),
    );
    expect(res?.status).toBe(503);
    expect(sent).toEqual([]);
  });
});

describe("formsOn", () => {
  it("reads nothing for previews, drafts and routes without a Form", async () => {
    const config = {};
    const off = { on: false, turnstile: null };
    const route = { kind: "page", page };
    expect(await formsOn(config, { siteId: SITE_ID, route, preview: true })).toEqual(off);
    const draft = { kind: "page", page: { ...page, status: "draft" } as Page };
    expect(await formsOn(config, { siteId: SITE_ID, route: draft, preview: false })).toEqual(off);
    const plain = { kind: "page", page: { ...page, sections: [] } as unknown as Page };
    expect(await formsOn(config, { siteId: SITE_ID, route: plain, preview: false })).toEqual(off);
    // no data directory: no backend, fields stay disabled
    expect(await formsOn(config, { siteId: SITE_ID, route, preview: false })).toEqual(off);
  });
});

describe("formTools (RFC-0056 §3)", () => {
  const route = { kind: "page", page };
  it("names the route's Forms only while they take posts and agents.webmcp is on", () => {
    const tools = formTools({ name: "Acme" }, { route, on: true, webmcp: true });
    expect(tools?.site).toBe("Acme");
    expect([...(tools?.names ?? [])]).toEqual([["sec_contact001:f", "f"]]);
    expect(formTools({ name: "Acme" }, { route, on: false, webmcp: true })).toBeUndefined();
    expect(formTools({ name: "Acme" }, { route, on: true, webmcp: false })).toBeUndefined();
    const plain = { kind: "page", page: { ...page, sections: [] } as unknown as Page };
    expect(formTools({ name: "Acme" }, { route: plain, on: true, webmcp: true })).toBeUndefined();
  });
});
