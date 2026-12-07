// @vitest-environment happy-dom
/**
 * RFC-0053 §3 (P7e): the form module (form.2.js) on a Form the renderer draws with forms on. It
 * posts the answers as JSON with a submission id it keeps until a post is received, solves the
 * challenge in a worker, marks field errors by code, shows the page's notes as the no-script
 * return does, follows only a same-site redirect, and leaves a Form whose fields are disabled
 * alone. RFC-0056 §2–§3 (form.2): the trap beside the form joins a post only after trusted input,
 * a consent box sends `_consent`, and a submit a browser agent invoked sends `_agent` and answers
 * through `respondWith` with the outcome and the page's note, never a value.
 */
import type { SurfaceComponent, SurfaceSection } from "@cloudhal/core-contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clientModule } from "../src/client-modules/registry.ts";
import type { MediaContext } from "../src/media.ts";
import { renderSurface } from "../src/surfaces.ts";

const FORM_ID = "ch-sec_contact01-f";
const REF = "page_contact01:sec_contact01:f";

const section = (props: object = {}) =>
  ({
    id: "sec_contact01",
    kind: "surface",
    catalog: "blog@1",
    components: [
      { id: "root", component: "Stack", children: ["f"] },
      {
        id: "f",
        component: "Form",
        props: {
          purpose: "contact",
          submitLabel: "Send",
          successMessage: "Thanks.",
          privacyHref: "/privacy",
          ...props,
        },
        children: ["email", "why"],
      },
      {
        id: "email",
        component: "TextField",
        props: { label: "Email", name: "email", kind: "email", required: true },
      },
      {
        id: "why",
        component: "CheckboxGroup",
        props: {
          label: "About",
          name: "topics",
          value: [],
          options: [
            { value: "a", label: "A" },
            { value: "b", label: "B" },
          ],
        },
      },
    ] as SurfaceComponent[],
  }) as SurfaceSection;

/** The DOM this test touches (the package's tsconfig has no DOM lib; happy-dom provides it). */
interface El {
  id: string;
  value: string;
  checked: boolean;
  textContent: string | null;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  dispatchEvent(e: unknown): boolean;
  requestSubmit(submitter?: El): void;
}
interface Inert {
  innerHTML: string;
  content: { querySelectorAll(s: string): { remove(): void }[] };
}
interface Doc {
  body: { innerHTML: string; replaceChildren(...nodes: unknown[]): void };
  createElement(tag: "template"): Inert;
  activeElement: El | null;
  defaultView: {
    location: { hash: string; assign(url: string): void };
    history: { replaceState(state: unknown, unused: string, url: string): void };
  } | null;
  querySelector(s: string): El | null;
  querySelectorAll(s: string): El[] & { length: number };
}
const doc = () => (globalThis as unknown as { document: Doc }).document;
const $ = (s: string) => doc().querySelector(s) as El;
const DomEvent = (globalThis as unknown as { Event: new (type: string, init?: object) => unknown })
  .Event;

const dataUrl = (code: string) =>
  `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;
let loads = 0;

/** Draws the Form (scripts left out: the test loads the module itself) and loads the module. */
async function page(on = true, props: object = {}, forms: object = {}): Promise<void> {
  const media = { forms: { on, node: "page_contact01", ...forms }, markup: 2 } as MediaContext;
  // parsed inert in a template, then drawn without its script tags
  const template = doc().createElement("template");
  template.innerHTML = renderSurface(section(props), { media });
  for (const script of template.content.querySelectorAll("script")) script.remove();
  doc().body.replaceChildren(template.content);
  // the browser's own checks pass (the server's are what these tests answer)
  const email = doc().querySelector('[name="email"]');
  if (email) email.value = "ada@example.org";
  await import(/* @vite-ignore */ dataUrl(`${clientModule("form").code}\n//${++loads}`));
}

interface Sent {
  url: string;
  body?: Record<string, unknown>;
}
let sent: Sent[];
let answers: (Response | (() => Response))[];

function serve(challenge?: object): void {
  sent = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    sent.push({
      url,
      ...(init?.body ? { body: JSON.parse(String(init.body)) as Record<string, unknown> } : {}),
    });
    if (url.startsWith("/__cloudhal/forms/challenge"))
      return challenge ? Response.json(challenge) : Response.json({}, { status: 404 });
    const next = answers.shift();
    return typeof next === "function" ? next() : (next ?? Response.json({}, { status: 500 }));
  });
}

const settle = () => new Promise((r) => setTimeout(r, 0));
async function submit(): Promise<void> {
  const form = $("form");
  form.dispatchEvent(new DomEvent("focusin", { bubbles: true }));
  const button = $('[data-slot="form-submit"]');
  form.requestSubmit(button);
  for (let i = 0; i < 10; i++) await settle();
}
const posts = () => sent.filter((s) => s.url === "/__cloudhal/forms");

beforeEach(() => {
  answers = [];
  doc().defaultView?.history.replaceState(null, "", "/contact");
  serve();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  doc().body.innerHTML = "";
});

describe("the form module (RFC-0053 §3, P7e)", () => {
  it("posts the answers as JSON and shows the success note", async () => {
    await page();
    for (const box of doc().querySelectorAll('[name="topics"]')) box.checked = true;
    answers.push(Response.json({ status: "received" }, { status: 201 }));
    await submit();
    const [post] = posts();
    expect(post?.body).toMatchObject({
      email: "ada@example.org",
      topics: ["a", "b"],
      _form: REF,
    });
    expect(String(post?.body?._id)).toMatch(/^fsub_[a-z2-7]{20}$/);
    // RFC-0056 §2: the trap is beside the form; no trusted input joined it; no agent, no consent
    expect(post?.body).not.toHaveProperty("website");
    expect(post?.body).not.toHaveProperty("_agent");
    expect(post?.body).not.toHaveProperty("_consent");
    // no challenge (it answered 404): no proof is sent
    expect(post?.body).not.toHaveProperty("_challenge");
    expect(doc().defaultView?.location.hash).toBe(`#${FORM_ID}-sent`);
    expect(doc().activeElement?.id).toBe(`${FORM_ID}-sent`);
    expect($('[name="email"]').value).toBe("");
    const button = $('[data-slot="form-submit"]');
    expect(button.textContent).toBe("Send");
    expect(button.hasAttribute("aria-busy")).toBe(false);
  });

  it("marks the send button while the post is under way", async () => {
    await page();
    let seen: Record<string, string | null> = {};
    answers.push(() => {
      const button = $('[data-slot="form-submit"]');
      seen = {
        text: button.textContent,
        busy: button.getAttribute("aria-busy"),
        disabled: button.getAttribute("aria-disabled"),
        pending: button.getAttribute("data-pending"),
        form: $("form").getAttribute("aria-busy"),
      };
      return Response.json({ status: "received" }, { status: 201 });
    });
    await submit();
    expect(seen).toEqual({
      text: "Sending…",
      busy: "true",
      disabled: "true",
      pending: "",
      form: "true",
    });
  });

  it("marks field errors by code and moves focus to the first", async () => {
    await page();
    answers.push(
      Response.json(
        {
          error: "invalid",
          fields: [
            { name: "email", code: "required" },
            { name: "topics", code: "not_an_option" },
          ],
        },
        { status: 400 },
      ),
    );
    await submit();
    const email = $('[name="email"]');
    expect(email.getAttribute("aria-invalid")).toBe("true");
    const emailError = $(`#${FORM_ID}-email-error`);
    expect(emailError.textContent).toBe("Please answer this.");
    expect(email.getAttribute("aria-describedby")).toBe(emailError.id);
    const group = $('[data-slot="checkbox-group"]');
    expect(group.getAttribute("aria-invalid")).toBe("true");
    expect($(`#${FORM_ID}-topics-error`).textContent).toBe("Please check this answer.");
    expect(doc().activeElement).toBe(email);
    // the next post clears them
    answers.push(Response.json({ status: "received" }, { status: 201 }));
    await submit();
    expect(doc().querySelectorAll('[data-slot="form-field-error"]')).toHaveLength(0);
    expect(email.hasAttribute("aria-invalid")).toBe(false);
    expect(email.hasAttribute("aria-describedby")).toBe(false);
  });

  it("shows the busy or error note, and keeps the submission id until a post is received", async () => {
    await page();
    answers.push(Response.json({ error: "rate_limited" }, { status: 429 }));
    await submit();
    expect(doc().defaultView?.location.hash).toBe(`#${FORM_ID}-busy`);
    answers.push(Response.json({ error: "not_delivered" }, { status: 502 }));
    await submit();
    expect(doc().defaultView?.location.hash).toBe(`#${FORM_ID}-error`);
    answers.push(Response.json({ status: "received" }, { status: 201 }));
    await submit();
    answers.push(Response.json({ status: "received" }, { status: 201 }));
    await submit();
    const ids = posts().map((p) => p.body?._id);
    expect(ids[0]).toBe(ids[1]);
    expect(ids[1]).toBe(ids[2]);
    expect(ids[3]).not.toBe(ids[2]);
  });

  it("solves the challenge in a worker and sends the proof", async () => {
    const solved: unknown[] = [];
    vi.stubGlobal(
      "Worker",
      class {
        onmessage: ((e: { data: unknown }) => void) | null = null;
        postMessage(m: unknown) {
          solved.push(m);
          setTimeout(() => this.onmessage?.({ data: "4711" }), 0);
        }
        terminate() {}
      },
    );
    let now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const expiresAt = new Date(now + 600_000).toISOString();
    serve({ challenge: "c.h.a", bits: 4, expiresAt });
    await page();
    $("form").dispatchEvent(new DomEvent("focusin", { bubbles: true }));
    for (let i = 0; i < 5; i++) await settle();
    now += 5_000; // past the minimum fill time
    answers.push(Response.json({ status: "received" }, { status: 201 }));
    await submit();
    expect(solved).toEqual([{ c: "c.h.a", b: 4 }]);
    expect(sent[0]?.url).toBe(`/__cloudhal/forms/challenge?form=${encodeURIComponent(REF)}`);
    expect(posts()[0]?.body).toMatchObject({ _challenge: "c.h.a", _solution: "4711" });
  });

  it("asks for a new challenge once when the server says the old one expired", async () => {
    let now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    vi.stubGlobal(
      "Worker",
      class {
        onmessage: ((e: { data: unknown }) => void) | null = null;
        postMessage() {
          now += 5_000; // solving takes past the minimum fill time
          setTimeout(() => this.onmessage?.({ data: "1" }), 0);
        }
        terminate() {}
      },
    );
    serve({ challenge: "c", bits: 1, expiresAt: new Date(now + 600_000).toISOString() });
    await page();
    answers.push(Response.json({ error: "challenge_expired" }, { status: 400 }));
    answers.push(Response.json({ status: "received" }, { status: 201 }));
    await submit();
    for (let i = 0; i < 20; i++) await settle();
    expect(posts()).toHaveLength(2);
    expect(sent.filter((s) => s.url.startsWith("/__cloudhal/forms/challenge"))).toHaveLength(2);
    expect(doc().defaultView?.location.hash).toBe(`#${FORM_ID}-sent`);
  });

  it("follows the Form's redirect when it is a path of this site", async () => {
    await page(true, { redirect: "/thanks" });
    const assign = vi.fn();
    vi.spyOn(
      doc().defaultView?.location as { assign(url: string): void },
      "assign",
    ).mockImplementation(assign);
    answers.push(Response.json({ status: "received" }, { status: 201 }));
    await submit();
    expect(assign).toHaveBeenCalledWith("/thanks");
  });

  it("leaves a Form whose fields are disabled alone", async () => {
    await page(false);
    const event = new DomEvent("submit", { cancelable: true }) as { defaultPrevented: boolean };
    $("form").dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(sent).toHaveLength(0);
  });
});

/** A stand-in for Turnstile's script: the widget it renders hands out tokens `t1`, `t2`, … */
interface Widget {
  options: Record<string, unknown>;
  box: unknown;
}
const SITE_KEY = "0x4AAAAAAAformtest";
let widgets: Widget[];
let scripts: { src: string }[];
let issued: number;
let failing: boolean;

function fakeTurnstile(): void {
  widgets = [];
  scripts = [];
  issued = 0;
  failing = false;
  const give = (w: Widget) =>
    setTimeout(() =>
      failing
        ? (w.options["error-callback"] as () => void)()
        : (w.options.callback as (t: string) => void)(`t${++issued}`),
    );
  const api = {
    render: (box: unknown, options: Record<string, unknown>) => {
      const w = { options, box };
      widgets.push(w);
      give(w);
      return `w${widgets.length}`;
    },
    reset: () => give(widgets[0] as Widget),
  };
  const head = (doc() as unknown as { head: { append(s: unknown): void } }).head;
  vi.spyOn(head, "append").mockImplementation((s: unknown) => {
    const script = s as { src: string; onload?: () => void };
    scripts.push(script);
    (globalThis as { turnstile?: unknown }).turnstile = api;
    setTimeout(() => script.onload?.());
  });
}

describe("form.1.js on a Turnstile site (#514)", () => {
  beforeEach(() => fakeTurnstile());
  afterEach(() => {
    delete (globalThis as { turnstile?: unknown }).turnstile;
  });

  it("draws the site key only while the Form takes posts", async () => {
    await page(true, {}, { turnstile: SITE_KEY });
    expect($("form").getAttribute("data-ch-turnstile")).toBe(SITE_KEY);
    await page(false, {}, { turnstile: SITE_KEY });
    expect($("form").hasAttribute("data-ch-turnstile")).toBe(false);
  });

  it("loads the widget once, draws it before the send button and posts its token", async () => {
    await page(true, {}, { turnstile: SITE_KEY });
    answers.push(Response.json({ status: "received" }, { status: 201 }));
    await submit();
    expect(scripts.map((s) => s.src)).toEqual([
      "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit",
    ]);
    expect(widgets).toHaveLength(1);
    expect(widgets[0]?.options).toMatchObject({
      sitekey: SITE_KEY,
      action: "form",
      "response-field": false,
    });
    const box = widgets[0]?.box as { nextElementSibling: unknown };
    expect(box.nextElementSibling).toBe($('[data-slot="form-submit"]'));
    // no proof-of-work challenge is asked for
    expect(sent.some((s) => s.url.startsWith("/__cloudhal/forms/challenge"))).toBe(false);
    expect(posts()[0]?.body).toMatchObject({ _form: REF, _turnstile: "t1" });
    expect(posts()[0]?.body).not.toHaveProperty("_challenge");
    // a token is single use: the next post resets the same widget for a new one
    $('[name="email"]').value = "ada@example.org";
    answers.push(Response.json({ status: "received" }, { status: 201 }));
    await submit();
    expect(scripts).toHaveLength(1);
    expect(widgets).toHaveLength(1);
    expect(posts()[1]?.body).toMatchObject({ _turnstile: "t2" });
  });

  it("never posts without a token: a widget error shows the error note", async () => {
    await page(true, {}, { turnstile: SITE_KEY });
    failing = true;
    await submit();
    expect(posts()).toHaveLength(0);
    expect(doc().defaultView?.location.hash).toBe(`#${FORM_ID}-error`);
  });
});

/** A submit event as a WebMCP browser dispatches it for a tool call (feature-detected fields). */
function agentSubmit(): { event: unknown; answer: () => Promise<unknown> | undefined } {
  let answer: Promise<unknown> | undefined;
  const event = new DomEvent("submit", { cancelable: true });
  Object.defineProperty(event, "agentInvoked", { value: true });
  Object.defineProperty(event, "respondWith", {
    value: (p: Promise<unknown>) => {
      answer = p;
    },
  });
  return { event, answer: () => answer };
}

describe("the form module with browser agents (RFC-0056 §3)", () => {
  it("labels a post an agent invoked and answers it with the outcome and the page's note", async () => {
    await page();
    answers.push(Response.json({ status: "received" }, { status: 201 }));
    const { event, answer } = agentSubmit();
    $("form").dispatchEvent(event);
    expect(await answer()).toEqual({ outcome: "sent", message: "Thanks." });
    expect(posts()[0]?.body).toMatchObject({ _agent: "1", email: "ada@example.org" });
  });

  it("answers field problems by name and the page's words, never a value", async () => {
    await page();
    answers.push(
      Response.json(
        { error: "invalid", fields: [{ name: "email", code: "invalid_email" }] },
        {
          status: 400,
        },
      ),
    );
    const { event, answer } = agentSubmit();
    $("form").dispatchEvent(event);
    const said = await answer();
    expect(said).toEqual({
      outcome: "error",
      message: "Please check this answer.",
      fields: ["email"],
    });
    expect(JSON.stringify(said)).not.toContain("ada@example.org");
  });

  it("answers busy and error as the page shows them", async () => {
    await page();
    answers.push(Response.json({ error: "rate_limited" }, { status: 429 }));
    const busy = agentSubmit();
    $("form").dispatchEvent(busy.event);
    expect(await busy.answer()).toEqual({
      outcome: "busy",
      message: "Too many tries right now. Please wait a minute, then send again.",
    });
    answers.push(Response.json({ error: "not_delivered" }, { status: 502 }));
    const error = agentSubmit();
    $("form").dispatchEvent(error.event);
    expect(await error.answer()).toEqual({
      outcome: "error",
      message: "Your answers were not sent. Please try again.",
    });
  });

  it("asks nothing of a submit the reader made, and sends a ticked consent box as _consent", async () => {
    await page();
    // a platform consent box (stage C) has no name: it is never a field or a tool parameter
    const box = doc().createElement("template");
    box.innerHTML = '<label><input type="checkbox" data-ch-consent> I agree</label>';
    const form = $("form") as unknown as { prepend(n: unknown): void };
    form.prepend(box.content);
    const consent = $("input[data-ch-consent]");
    expect(consent.getAttribute("name")).toBeNull();
    consent.checked = true;
    const respond = vi.fn();
    const event = new DomEvent("submit", { cancelable: true });
    Object.defineProperty(event, "respondWith", { value: respond });
    answers.push(Response.json({ status: "received" }, { status: 201 }));
    $("form").dispatchEvent(event);
    for (let i = 0; i < 10; i++) await settle();
    expect(respond).not.toHaveBeenCalled();
    expect(posts()[0]?.body).toMatchObject({ _consent: "1" });
    expect(posts()[0]?.body).not.toHaveProperty("_agent");
  });
});
