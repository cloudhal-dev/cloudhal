/**
 * RFC-0057 §5: a post end to end (steps 1–10 of RFC-0053 §3, delivery and the answer) and the
 * deliveries per provider: bodies, signatures, the `302` rule, timeouts. Nothing is stored, so the
 * tests watch the outbound requests and the log, which must never hold a value.
 */
import { CommentLimiter, issueChallenge, ReplayCache } from "@cloudhal/comments";
import type { FormSubmission } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import {
  defaultFormSettings,
  deliverForm,
  deriveFormKeys,
  type FormDestination,
  type FormLogEvent,
  type FormMail,
  type FormPipelineDeps,
  type FormSettings,
  FormSpecCache,
  formChallengeResponse,
  formResponse,
  handleFormChallenge,
  handleFormPost,
  verifyDeliverySignature,
} from "../src/index.ts";
import { TEST_FORMS_KEY } from "../src/testing.ts";
import { nodes, REF, REF_STRING, SITE } from "./fixtures.ts";

const HOOK: FormDestination = {
  id: "dst_0123456789AB",
  provider: "webhook",
  label: "Hook",
  forms: "all",
  url: "https://hooks.example.net/in",
};
const SECRET = "whsec_test";
const T0 = new Date("2026-12-07T10:00:00Z");
const LATER = new Date(T0.getTime() + 5_000);

interface Sent {
  url: string;
  init: RequestInit;
}

async function setup(
  over: Partial<FormSettings> = {},
  answer: (url: string) => Response | Promise<Response> = () => new Response("ok"),
) {
  const keys = await deriveFormKeys(TEST_FORMS_KEY);
  const sent: Sent[] = [];
  const log: FormLogEvent[] = [];
  const settings: FormSettings = {
    ...defaultFormSettings(SITE),
    enabled: true,
    destinations: [HOOK],
    ...over,
  };
  const cache = new FormSpecCache();
  const deps: FormPipelineDeps = {
    siteId: SITE,
    hosts: ["example.com"],
    clientAddress: "203.0.113.7",
    now: () => LATER,
    settings: async () => settings,
    keys,
    limiter: new CommentLimiter({ submissionsPerMinute: settings.rate }),
    replay: new ReplayCache(),
    resolve: (ref) => cache.resolve(nodes(), ref),
    delivery: {
      transports: {
        webhook: async (url, init) => {
          sent.push({ url, init });
          return answer(url);
        },
      },
      secret: async (name) => (name === `webhook:${HOOK.id}` ? SECRET : null),
    },
    log: (e) => log.push(e),
  };
  const challenge = async () =>
    (
      await issueChallenge(keys.pow, {
        siteId: SITE,
        target: REF_STRING,
        kind: "form",
        bits: 0,
        now: T0,
      })
    ).challenge;
  return { deps, sent, log, challenge };
}

const request = (
  body: Record<string, string | string[]>,
  { json = true, headers = {} as Record<string, string> } = {},
) => {
  const form = new URLSearchParams();
  for (const [k, v] of Object.entries(body))
    for (const x of Array.isArray(v) ? v : [v]) form.append(k, x);
  return new Request("https://example.com/__cloudhal/forms", {
    method: "POST",
    headers: {
      host: "example.com",
      "sec-fetch-site": "same-origin",
      "content-type": json ? "application/json" : "application/x-www-form-urlencoded",
      ...headers,
    },
    body: json ? JSON.stringify(body) : form.toString(),
  });
};

const answers = { email: "ada@example.com", message: "Hello from Ada" };

describe("POST /__cloudhal/forms", () => {
  it("delivers a checked post, signed, and answers 201", async () => {
    const { deps, sent, challenge } = await setup();
    const outcome = await handleFormPost(
      request({
        _form: REF_STRING,
        _challenge: await challenge(),
        _solution: "0",
        _id: "fsub_RETRY0000001",
        ...answers,
      }),
      deps,
    );
    expect(outcome).toMatchObject({ kind: "received", delivered: true });
    const res = formResponse(outcome);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ status: "received" });
    expect(sent).toHaveLength(1);
    const headers = sent[0]?.init.headers as Record<string, string>;
    const body = sent[0]?.init.body as string;
    expect(sent[0]?.init.redirect).toBe("manual");
    expect(headers["Cloudhal-Delivery-Id"]).toBe("fsub_RETRY0000001");
    expect(
      await verifyDeliverySignature({
        secret: SECRET,
        header: headers["Cloudhal-Signature"] ?? null,
        body,
        now: LATER,
      }),
    ).toBe(true);
    const doc = JSON.parse(body) as FormSubmission;
    expect(doc).toMatchObject({ proof: "pow", form: REF, page: { path: "/contact" } });
    expect(doc.values.map((v) => v.name)).toEqual(["email", "message", "call"]);
  });

  it("still takes a challenge signed before a key rotation, until it expires (#546)", async () => {
    const { deps, challenge } = await setup();
    const issuedBefore = await challenge(); // under TEST_FORMS_KEY, now the previous key
    const fresh = await deriveFormKeys(`${TEST_FORMS_KEY}-rotated`);
    const post = (keys: Partial<FormPipelineDeps>, id: string) =>
      handleFormPost(
        request({
          _form: REF_STRING,
          _challenge: issuedBefore,
          _solution: "0",
          _id: id,
          ...answers,
        }),
        { ...deps, keys: fresh, replay: new ReplayCache(), ...keys },
      );
    // without the previous key the old challenge reads as forged: dropped, nothing sent
    expect(await post({}, "fsub_ROTATE0000001")).toMatchObject({
      kind: "received",
      delivered: false,
    });
    expect(await post({ previousKeys: deps.keys }, "fsub_ROTATE0000002")).toMatchObject({
      kind: "received",
      delivered: true,
    });
    const expired = await post(
      { previousKeys: deps.keys, now: () => new Date(T0.getTime() + 24 * 3600_000) },
      "fsub_ROTATE0000003",
    );
    expect(expired).toMatchObject({ status: 400 });
  });

  it("sends a form post to the Form's notes with 303s", async () => {
    const { deps, challenge } = await setup();
    const ok = await handleFormPost(
      request(
        { _form: REF_STRING, _challenge: await challenge(), _solution: "0", ...answers },
        { json: false },
      ),
      deps,
    );
    expect(formResponse(ok).headers.get("location")).toBe("/contact#ch-sec_contact001-f-sent");
    const bad = await handleFormPost(
      request(
        { _form: REF_STRING, _challenge: await challenge(), _solution: "0" },
        { json: false },
      ),
      deps,
    );
    expect(formResponse(bad).headers.get("location")).toBe("/contact#ch-sec_contact001-f-error");
  });

  it("answers 404 when forms are off, the Form is unknown or not published", async () => {
    const off = await setup({ enabled: false });
    expect(await handleFormPost(request({ _form: REF_STRING }), off.deps)).toMatchObject({
      status: 404,
    });
    const { deps } = await setup();
    expect(
      await handleFormPost(request({ _form: "page_contact01:sec_contact001:nope" }), deps),
    ).toMatchObject({
      status: 404,
    });
    expect(await handleFormPost(request({ _form: "../../etc" }), deps)).toMatchObject({
      status: 404,
    });
  });

  it("refuses other origins and methods", async () => {
    const { deps } = await setup();
    const cross = request({ _form: REF_STRING }, { headers: { "sec-fetch-site": "cross-site" } });
    expect(await handleFormPost(cross, deps)).toMatchObject({ status: 403 });
    const get = new Request("https://example.com/__cloudhal/forms");
    const res = formResponse(await handleFormPost(get, deps));
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("POST");
  });

  it("answers a filled honeypot, a bad proof and a blocked word like success, sending nothing", async () => {
    const { deps, sent, challenge } = await setup({ blockedWords: ["casino"] });
    const trap = await handleFormPost(
      request({ _form: REF_STRING, website: "x", ...answers }),
      deps,
    );
    const forged = await handleFormPost(
      request({
        _form: REF_STRING,
        _challenge: "v1.e30.AAAAAAAAAAAAAAAAAAAAAA",
        _solution: "0",
        ...answers,
      }),
      deps,
    );
    const spam = await handleFormPost(
      request({
        _form: REF_STRING,
        _challenge: await challenge(),
        _solution: "0",
        ...answers,
        message: "Casino!",
      }),
      deps,
    );
    for (const o of [trap, forged, spam]) {
      expect(o).toMatchObject({ kind: "received", delivered: false });
      expect(formResponse(o).status).toBe(201);
    }
    expect(sent).toHaveLength(0);
  });

  it("uses a challenge once", async () => {
    const { deps, sent, challenge } = await setup();
    const c = await challenge();
    await handleFormPost(
      request({ _form: REF_STRING, _challenge: c, _solution: "0", ...answers }),
      deps,
    );
    const again = await handleFormPost(
      request({ _form: REF_STRING, _challenge: c, _solution: "0", ...answers }),
      deps,
    );
    expect(again).toMatchObject({ kind: "received", delivered: false });
    expect(sent).toHaveLength(1);
  });

  it("takes a post without script only when the site allows it, labelled no-script", async () => {
    const strict = await setup();
    expect(
      await handleFormPost(request({ _form: REF_STRING, ...answers }), strict.deps),
    ).toMatchObject({
      status: 403,
      error: "script_required",
    });
    const open = await setup({ allowWithoutScript: true });
    const o = await handleFormPost(
      request({ _form: REF_STRING, ...answers, message: "see https://x.example" }),
      open.deps,
    );
    expect(o).toMatchObject({ kind: "received", delivered: true });
    const doc = JSON.parse(open.sent[0]?.init.body as string) as FormSubmission;
    expect(doc.proof).toBe("no-script");
    expect(doc.labels).toEqual(["links", "no-script"]);
  });

  it("labels a post a browser agent sent for the reader (RFC-0056 §3), and only with _agent=1", async () => {
    const { deps, sent, challenge } = await setup();
    const post = async (agent?: string) =>
      handleFormPost(
        request({
          _form: REF_STRING,
          _challenge: await challenge(),
          _solution: "0",
          ...(agent === undefined ? {} : { _agent: agent }),
          ...answers,
        }),
        deps,
      );
    expect(await post("1")).toMatchObject({ kind: "received", delivered: true });
    expect(await post("yes")).toMatchObject({ kind: "received", delivered: true });
    expect(await post()).toMatchObject({ kind: "received", delivered: true });
    const labels = sent.map((s) => (JSON.parse(s.init.body as string) as FormSubmission).labels);
    expect(labels).toEqual([["agent"], undefined, undefined]);
    // the envelope key is never an answer
    const doc = JSON.parse(sent[0]?.init.body as string) as FormSubmission;
    expect(doc.values.map((v) => v.name)).not.toContain("_agent");
  });

  it("refuses unknown fields and names invalid ones", async () => {
    const { deps, challenge } = await setup();
    expect(
      await handleFormPost(
        request({
          _form: REF_STRING,
          _challenge: await challenge(),
          _solution: "0",
          ...answers,
          extra: "1",
        }),
        deps,
      ),
    ).toMatchObject({ status: 400, error: "unknown_field" });
    const res = formResponse(
      await handleFormPost(
        request({
          _form: REF_STRING,
          _challenge: await challenge(),
          _solution: "0",
          email: "nope",
        }),
        deps,
      ),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "invalid",
      fields: [{ name: "email", code: "invalid" }],
    });
  });

  it("limits a client per minute with the site's rate", async () => {
    const { deps } = await setup({ rate: 1, allowWithoutScript: true });
    await handleFormPost(request({ _form: REF_STRING, ...answers }), deps);
    const res = formResponse(
      await handleFormPost(request({ _form: REF_STRING, ...answers }, { json: false }), deps),
    );
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/contact#ch-sec_contact001-f-busy");
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("answers 502 when a destination refuses, logging codes and ids only", async () => {
    const { deps, log, challenge } = await setup(
      {},
      () => new Response("Ada said hello", { status: 500 }),
    );
    const o = await handleFormPost(
      request({ _form: REF_STRING, _challenge: await challenge(), _solution: "0", ...answers }),
      deps,
    );
    const res = formResponse(o);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "not_delivered" });
    expect(log).toEqual([{ code: "refused", destinationId: HOOK.id, status: 500 }]);
    expect(JSON.stringify(log)).not.toContain("ada");
  });

  it("is not delivered when no destination names the Form", async () => {
    const { deps, log, challenge } = await setup({
      destinations: [{ ...HOOK, forms: [{ ...REF, componentId: "other" }] }],
    });
    const o = await handleFormPost(
      request({ _form: REF_STRING, _challenge: await challenge(), _solution: "0", ...answers }),
      deps,
    );
    expect(o).toMatchObject({ status: 502 });
    expect(log).toEqual([{ code: "no_destination" }]);
  });
});

describe("GET /__cloudhal/forms/challenge", () => {
  it("issues a form challenge for a published Form only", async () => {
    const { deps } = await setup();
    const url = (ref: string) =>
      new Request(`https://example.com/__cloudhal/forms/challenge?form=${ref}`);
    const ok = formChallengeResponse(await handleFormChallenge(url(REF_STRING), deps));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect(((await ok.json()) as { challenge: string }).challenge).toMatch(/^v1\./);
    expect((await handleFormChallenge(url("page_contact01:sec_contact001:x"), deps)).kind).toBe(
      "error",
    );
    expect(await handleFormChallenge(url("bad"), deps)).toMatchObject({ status: 400 });
  });

  it("has none when the site uses Turnstile or forms are off", async () => {
    const ts = await setup({ protection: "turnstile" });
    const req = new Request(`https://example.com/__cloudhal/forms/challenge?form=${REF_STRING}`);
    expect(await handleFormChallenge(req, ts.deps)).toMatchObject({ status: 404 });
  });
});

describe("deliveries", () => {
  const doc = {
    schemaVersion: 1,
    id: "fsub_ABCDEFGHIJKLMNOPQRST",
    siteId: SITE,
    form: REF,
    snapshotId: "snap_forms00001",
    purpose: "contact",
    values: [
      { kind: "personal", type: "email", name: "email", label: "Email", value: "ada@example.com" },
      { kind: "choices", name: "topics", label: "Topics", values: ["sales", "help"] },
      { kind: "flag", name: "call", label: "Call me", value: false },
    ],
    page: { path: "/contact", title: "Contact" },
    proof: "pow",
    createdAt: T0.toISOString(),
  } as FormSubmission;
  const base = { secret: async () => SECRET, now: () => T0 };

  it("posts urlencoded fields, unsigned, to a form endpoint", async () => {
    const seen: RequestInit[] = [];
    const [r] = await deliverForm(
      doc,
      [
        {
          id: "dst_FORMENDPOINT",
          provider: "form-endpoint",
          label: "F",
          forms: "all",
          url: "https://formspree.io/f/x",
        },
      ],
      {
        ...base,
        transports: {
          webhook: async (_u, init) => {
            seen.push(init);
            return new Response(null, { status: 200 });
          },
        },
      },
    );
    expect(r?.code).toBe("delivered");
    const headers = seen[0]?.headers as Record<string, string>;
    expect(headers["content-type"]).toBe("application/x-www-form-urlencoded");
    expect(headers["Cloudhal-Signature"]).toBeUndefined();
    expect(seen[0]?.body).toBe("email=ada%40example.com&topics=sales&topics=help&call=no");
  });

  it("counts a 302 as delivered for a sheet script only", async () => {
    const found = {
      webhook: async () => new Response(null, { status: 302, headers: { location: "https://x" } }),
    };
    const [sheet, hook] = await deliverForm(
      doc,
      [
        {
          id: "dst_SHEETSCRIPT1",
          provider: "sheet-script",
          label: "S",
          forms: "all",
          url: "https://script.google.com/macros/s/x/exec",
        },
        HOOK,
      ],
      { ...base, transports: found },
    );
    expect(sheet?.code).toBe("delivered");
    expect(hook).toEqual({ destinationId: HOOK.id, code: "refused", status: 302 });
  });

  it("mails a mailbox with Reply-To only when opted in, and marks tests", async () => {
    const mails: FormMail[] = [];
    const box: FormDestination = {
      id: "dst_MAILBOX00001",
      provider: "mailbox",
      label: "M",
      forms: "all",
      to: ["owner@example.org"],
    };
    await deliverForm(doc, [box, { ...box, id: "dst_MAILBOX00002", replyTo: "email" }], {
      ...base,
      test: true,
      transports: { email: async (m) => void mails.push(m) },
    });
    expect(mails[0]?.replyTo).toBeUndefined();
    expect(mails[1]?.replyTo).toBe("ada@example.com");
    expect(mails[0]?.subject).toBe("[Test] Contact: contact");
    expect(mails[0]?.headers).toEqual({ "Cloudhal-Delivery-Id": doc.id, "Cloudhal-Test": "1" });
    expect(mails[0]?.text).toContain("Topics:\nsales, help");
    expect(JSON.parse(mails[0]?.attachment.json ?? "{}")).toEqual(doc);
  });

  it("fails a destination with no transport, no secret or no answer in time", async () => {
    const slow = {
      webhook: (_u: string, init: RequestInit) =>
        new Promise<Response>((_r, reject) =>
          init.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
        ),
    };
    const results = await deliverForm(
      doc,
      [
        HOOK,
        { ...HOOK, id: "dst_NOSECRET0001" },
        { id: "dst_WORKER000001", provider: "worker", label: "W", forms: "all", binding: "FORM_X" },
      ],
      {
        ...base,
        secret: async (n) => (n.endsWith(HOOK.id) ? SECRET : null),
        timeoutMs: 20,
        transports: slow,
      },
    );
    expect(results.map((r) => r.code)).toEqual(["timeout", "no_secret", "no_transport"]);
  });
});
