// @vitest-environment happy-dom
/**
 * RFC-0053 §1 stage C (P8d): a Stepper's markup (every step drawn, the list, status and buttons
 * hidden until the module runs) and stepper.1.js with form.1.js: one step at a time, Next only
 * once the step's fields pass, the send button on the last step, a submit before it counted as
 * Next, and the step of a field the site marks invalid shown again.
 */
import type { SurfaceComponent, SurfaceSection } from "@cloudhal/core-contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clientModule } from "../src/client-modules/registry.ts";
import type { MediaContext } from "../src/media.ts";
import { renderSurface } from "../src/surfaces.ts";

const section = () =>
  ({
    id: "sec_quote01",
    kind: "surface",
    catalog: "blog@1",
    components: [
      { id: "root", component: "Stack", children: ["f"] },
      {
        id: "f",
        component: "Form",
        props: {
          purpose: "quote",
          submitLabel: "Ask for a quote",
          successMessage: "Thanks.",
          privacyHref: "/privacy",
        },
        children: ["st"],
      },
      { id: "st", component: "Stepper", children: ["one", "two", "three"] },
      { id: "one", component: "Fieldset", props: { label: "You" }, children: ["email"] },
      { id: "two", component: "Fieldset", props: { label: "The job" }, children: ["job"] },
      { id: "three", component: "Fieldset", props: { label: "When" }, children: ["when"] },
      {
        id: "email",
        component: "TextField",
        props: { label: "Email", name: "email", kind: "email", required: true },
      },
      { id: "job", component: "TextArea", props: { label: "What", name: "job", required: true } },
      { id: "when", component: "TextField", props: { label: "When", name: "when" } },
    ] as SurfaceComponent[],
  }) as SurfaceSection;

/** The DOM this test touches (the package's tsconfig has no DOM lib; happy-dom provides it). */
interface El {
  id: string;
  value: string;
  hidden: boolean;
  textContent: string | null;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  click(): void;
  requestSubmit(submitter?: El): void;
  querySelectorAll(s: string): El[];
}
interface Doc {
  body: { innerHTML: string; replaceChildren(...nodes: unknown[]): void };
  createElement(tag: "template"): {
    innerHTML: string;
    content: { querySelectorAll(s: string): { remove(): void }[] };
  };
  activeElement: El | null;
  defaultView: { history: { replaceState(s: unknown, u: string, url: string): void } } | null;
  querySelector(s: string): El | null;
  querySelectorAll(s: string): El[];
}
const doc = () => (globalThis as unknown as { document: Doc }).document;
const $ = (s: string) => doc().querySelector(s) as El;
const html = (media: MediaContext = {}) => renderSurface(section(), { media });

const dataUrl = (code: string) =>
  `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;
let loads = 0;
const load = (name: string) =>
  import(/* @vite-ignore */ dataUrl(`${clientModule(name).code}\n//${++loads}`));

async function page(): Promise<void> {
  const media = { forms: { on: true, node: "page_quote01" }, markup: 2 } as MediaContext;
  const template = doc().createElement("template");
  template.innerHTML = html(media);
  for (const script of template.content.querySelectorAll("script")) script.remove();
  doc().body.replaceChildren(template.content);
  await load("stepper");
  await load("form");
}

const shown = () =>
  [...doc().querySelectorAll('[data-slot="stepper-content"] > [data-slot="fieldset"]')].map(
    (s) => !s.hidden,
  );
const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
};

let posts: Record<string, unknown>[];
let answers: Response[];
beforeEach(() => {
  posts = [];
  answers = [];
  doc().defaultView?.history.replaceState(null, "", "/quote");
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.startsWith("/__cloudhal/forms/challenge")) return Response.json({}, { status: 404 });
    posts.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return answers.shift() ?? Response.json({}, { status: 500 });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  doc().body.innerHTML = "";
});

describe("Stepper markup (RFC-0053 §1 stage C)", () => {
  it("draws every step, and the list, status and buttons hidden until the module runs", () => {
    const template = doc().createElement("template");
    template.innerHTML = html();
    doc().body.replaceChildren(template.content);
    expect(shown()).toEqual([true, true, true]);
    const list = $('[data-slot="stepper-steps"]');
    expect(list.hidden).toBe(true);
    expect(list.getAttribute("aria-label")).toBe("Steps");
    expect([...list.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
      "You",
      "The job",
      "When",
    ]);
    expect(list.querySelectorAll("li")[0]?.getAttribute("aria-current")).toBe("step");
    expect($('[data-slot="stepper-status"]').hidden).toBe(true);
    expect($('[data-slot="stepper-nav"]').hidden).toBe(true);
    expect($('[data-slot="stepper"]').getAttribute("data-ch-status")).toBe("Step {n} of {total}");
    expect(html()).toContain(`<script type="module" src="${clientModule("stepper").path}">`);
  });

  it("speaks the reader's language", () => {
    const template = doc().createElement("template");
    template.innerHTML = html({ locale: "tr" });
    doc().body.replaceChildren(template.content);
    expect($('[data-slot="stepper-next"]').textContent).not.toBe("Next");
    expect($('[data-slot="stepper"]').getAttribute("data-ch-status")).toContain("{n}");
  });
});

describe("stepper.1.js (RFC-0053 §1 stage C)", () => {
  it("shows one step at a time and the send button only on the last", async () => {
    await page();
    expect(shown()).toEqual([true, false, false]);
    expect($('[data-slot="stepper-status"]').textContent).toBe("Step 1 of 3");
    expect($('[data-slot="stepper-back"]').hidden).toBe(true);
    expect($('[data-slot="form-submit"]').hidden).toBe(true);
    // the email is required: Next stays on the step
    $('[data-slot="stepper-next"]').click();
    expect(shown()).toEqual([true, false, false]);
    $('[name="email"]').value = "ada@example.org";
    $('[data-slot="stepper-next"]').click();
    expect(shown()).toEqual([false, true, false]);
    expect(doc().activeElement?.id).toBe("");
    const items = $('[data-slot="stepper-steps"]').querySelectorAll("li");
    expect(items[0]?.hasAttribute("data-complete")).toBe(true);
    expect(items[1]?.getAttribute("aria-current")).toBe("step");
    expect($('[data-slot="stepper-status"]').textContent).toBe("Step 2 of 3");
    $('[data-slot="stepper-back"]').click();
    expect(shown()).toEqual([true, false, false]);
    $('[data-slot="stepper-next"]').click();
    $('[name="job"]').value = "A new roof";
    $('[data-slot="stepper-next"]').click();
    expect(shown()).toEqual([false, false, true]);
    expect($('[data-slot="stepper-next"]').hidden).toBe(true);
    expect($('[data-slot="form-submit"]').hidden).toBe(false);
  });

  it("counts a submit before the last step as Next, and sends nothing", async () => {
    await page();
    $('[name="email"]').value = "ada@example.org";
    $("form").requestSubmit();
    await settle();
    expect(posts).toEqual([]);
    expect(shown()).toEqual([false, true, false]);
  });

  it("sends every step's answers, and shows the step of a field the site marks", async () => {
    await page();
    $('[name="email"]').value = "ada@example.org";
    $('[data-slot="stepper-next"]').click();
    $('[name="job"]').value = "A new roof";
    $('[data-slot="stepper-next"]').click();
    answers.push(
      Response.json(
        { error: "invalid", fields: [{ name: "email", code: "invalid" }] },
        { status: 400 },
      ),
    );
    $("form").requestSubmit($('[data-slot="form-submit"]'));
    await settle();
    expect(posts[0]).toMatchObject({ email: "ada@example.org", job: "A new roof", when: "" });
    expect(shown()).toEqual([true, false, false]);
    expect(doc().activeElement?.getAttribute("name")).toBe("email");
  });
});
