/**
 * RFC-0053 §1–§3 stage B (RFC-0057): the Form's markup. A native form posting to the site's own
 * endpoint, fields named only in form mode, the ref on the send button, the trap field, the
 * `:target` notes, and fields disabled until the site takes posts (a preview says why).
 */
import type { SurfaceComponent, SurfaceSection } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { clientModule } from "../src/client-modules/registry.ts";
import type { MediaContext } from "../src/media.ts";
import { renderSurface } from "../src/surfaces.ts";
import { parse } from "./gallery/dom.ts";

const FORM = {
  purpose: "contact",
  submitLabel: "Send message",
  successMessage: "Thanks, we answer within two days.",
  privacyHref: "/privacy",
};

const FIELDS = [
  {
    id: "email",
    component: "TextField",
    props: { label: "Email", name: "email", kind: "email", autocomplete: "email", required: true },
  },
  { id: "msg", component: "TextArea", props: { label: "Message", name: "message" } },
  {
    id: "how",
    component: "RadioGroup",
    props: {
      label: "Reply by",
      name: "reply",
      options: [
        { value: "mail", label: "Mail" },
        { value: "call", label: "Call" },
      ],
    },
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
  { id: "ok", component: "Checkbox", props: { label: "Call me", name: "call" } },
];

const section = (props: object = {}, extra: object[] = []) =>
  ({
    id: "sec_contact01",
    kind: "surface",
    catalog: "blog@1",
    components: [
      {
        id: "root",
        component: "Stack",
        children: ["f", ...extra.map((c) => (c as { id: string }).id)],
      },
      {
        id: "f",
        component: "Form",
        props: { ...FORM, ...props },
        children: FIELDS.map((c) => c.id),
      },
      ...FIELDS,
      ...extra,
    ] as SurfaceComponent[],
  }) as SurfaceSection;

const draw = (media: MediaContext, props?: object, extra?: object[]) =>
  parse(renderSurface(section(props, extra), { media }));

const ON: MediaContext = { forms: { node: "page_contact01", on: true } };

describe("Form markup (RFC-0053 stage B)", () => {
  it("posts to the site's own endpoint, with its ref on the send button", () => {
    const doc = draw(ON, { redirect: "/thanks" });
    const form = doc.querySelector('form[data-slot="form"]');
    expect(form?.getAttribute("method")).toBe("post");
    expect(form?.getAttribute("action")).toBe("/__cloudhal/forms");
    expect(form?.getAttribute("data-ch-form")).toBe("page_contact01:sec_contact01:f");
    expect(form?.getAttribute("data-ch-redirect")).toBe("/thanks");
    const send = doc.querySelector('[data-slot="form-submit"]');
    expect(send?.outerHTML).toBe(
      '<button data-slot="form-submit" type="submit" name="_form" value="page_contact01:sec_contact01:f">Send message</button>',
    );
    expect(doc.querySelector('input[type="hidden"]')).toBeNull();
    expect(doc.querySelector('[data-slot="form-fields"]')?.hasAttribute("disabled")).toBe(false);
    expect(doc.querySelector('[data-slot="form-privacy"] a')?.getAttribute("href")).toBe(
      "/privacy",
    );
  });

  it("draws the site's notice for its purpose before the privacy link (RFC-0053 §7)", () => {
    const notices = { contact: "We answer within two days & delete <it>.", quote: "Other." };
    const doc = draw({ forms: { ...ON.forms, notices } });
    const privacy = doc.querySelector('[data-slot="form-privacy"]');
    expect(privacy?.textContent).toBe(
      "We answer within two days & delete <it>. How we use your answers",
    );
    expect(privacy?.querySelector("it")).toBeNull();
    expect(privacy?.querySelector("a")?.getAttribute("href")).toBe("/privacy");
    // a purpose without a notice draws the link alone
    const quote = draw({ forms: { ...ON.forms, notices: { contact: "x" } } }, { purpose: "quote" });
    expect(quote.querySelector('[data-slot="form-privacy"]')?.textContent).toBe(
      "How we use your answers",
    );
  });

  it("draws a newsletter's notice as its consent box, never ticked (RFC-0057 §8)", () => {
    // a newsletter Form holds one required email field and at most four fields
    const signup = (media: MediaContext, purpose = "newsletter") =>
      parse(
        renderSurface(
          {
            ...section(),
            components: [
              { id: "root", component: "Stack", children: ["f"] },
              {
                id: "f",
                component: "Form",
                props: { ...FORM, purpose },
                children: ["email"],
              },
              FIELDS[0],
            ],
          } as SurfaceSection,
          { media },
        ),
      );
    const notices = { newsletter: "Monthly news & offers." };
    const doc = signup({ forms: { ...ON.forms, notices } });
    const consent = doc.querySelector('[data-slot="form-consent"]');
    const box = consent?.querySelector("input");
    expect(box?.getAttribute("type")).toBe("checkbox");
    expect(box?.getAttribute("name")).toBe("_consent");
    expect(box?.hasAttribute("required")).toBe(true);
    expect(box?.hasAttribute("checked")).toBe(false);
    expect(consent?.textContent?.trim()).toBe("Monthly news & offers.");
    // the notice is the box's label, so the privacy line holds the link alone
    expect(doc.querySelector('[data-slot="form-privacy"]')?.textContent).toBe(
      "How we use your answers",
    );
    expect(doc.querySelector('[data-slot="form-sent"]')?.textContent).toBe(
      "Thanks, we answer within two days. Check your inbox and open the link we sent to confirm.",
    );
    // without a notice the kit's words label it; other purposes draw no box
    const bare = signup(ON);
    expect(bare.querySelector('[data-slot="form-consent"]')?.textContent?.trim()).toBe(
      "Yes, send me this newsletter by email.",
    );
    expect(signup(ON, "contact").querySelector('[data-slot="form-consent"]')).toBeNull();
  });

  it("names its fields, and only its fields", () => {
    const doc = draw(ON, {}, [
      {
        id: "loose",
        component: "TextField",
        props: { label: "Loose", name: "loose", value: { path: "/x" } },
      },
    ]);
    expect(
      doc
        .querySelector('[data-slot="text-field"] input[name="email"]')
        ?.getAttribute("autocomplete"),
    ).toBe("email");
    expect(doc.querySelector('textarea[name="message"]')).not.toBeNull();
    expect(
      [...doc.querySelectorAll('input[type="radio"]')].map((r) => r.getAttribute("name")),
    ).toEqual(["reply", "reply"]);
    expect(
      [...doc.querySelectorAll('[data-slot="checkbox-group-input"]')].map((r) =>
        r.getAttribute("name"),
      ),
    ).toEqual(["topics", "topics"]);
    expect(doc.querySelector('input[type="checkbox"][name="call"]')).not.toBeNull();
    // Outside the Form, a field keeps local mode: its name is data, not an attribute.
    expect(doc.querySelector('input[name="loose"]')).toBeNull();
  });

  it("draws the trap field out of sight, unnamed by assistive technology", () => {
    const doc = draw(ON);
    const trap = doc.querySelector('[data-slot="form-trap"]');
    expect(trap?.getAttribute("aria-hidden")).toBe("true");
    const input = trap?.querySelector("input");
    expect([
      input?.getAttribute("name"),
      input?.getAttribute("tabindex"),
      input?.getAttribute("autocomplete"),
      input?.getAttribute("data-ch-trap-for"),
    ]).toEqual(["website", "-1", "off", doc.querySelector("form")?.getAttribute("id")]);
    // RFC-0056 §2: beside the form, not one of its controls (an agent never fills it)
    expect(trap?.closest("form")).toBeNull();
    expect(trap?.previousElementSibling?.tagName).toBe("FORM");
    expect(doc.querySelector('form [name="website"]')).toBeNull();
  });

  it("draws the notes a post returns to, hidden until the URL names them", () => {
    const doc = draw(ON);
    const id = doc.querySelector("form")?.getAttribute("id");
    const notes = [...doc.querySelectorAll('[data-slot^="form-"][hidden]')].map((n) => [
      n.getAttribute("data-slot"),
      n.getAttribute("id"),
      n.getAttribute("role"),
      n.textContent,
    ]);
    expect(notes).toEqual([
      ["form-sent", `${id}-sent`, "status", FORM.successMessage],
      ["form-error", `${id}-error`, "alert", "Your answers were not sent. Please try again."],
      [
        "form-busy",
        `${id}-busy`,
        "alert",
        "Too many tries right now. Please wait a minute, then send again.",
      ],
    ]);
  });

  it("disables its fields until the site takes posts, and says why in previews", () => {
    for (const media of [
      {},
      { forms: { node: "page_contact01" } },
      { forms: { on: true } },
    ] as MediaContext[]) {
      const doc = draw(media);
      expect(
        doc.querySelector('[data-slot="form-fields"]')?.hasAttribute("disabled"),
        JSON.stringify(media),
      ).toBe(true);
      expect(doc.querySelector('[data-slot="form-off"]')).toBeNull();
    }
    expect(draw({ forms: { on: true } }).querySelector("[data-ch-form], [name=_form]")).toBeNull();
    expect(
      draw({ preview: true, forms: { node: "page_contact01" } }).querySelector(
        '[data-slot="form-off"]',
      )?.textContent,
    ).toBe("Preview: readers can't send this form until the site's forms are turned on.");
  });

  it("speaks the reader's language", () => {
    const doc = draw({ ...ON, locale: "tr" });
    expect(doc.querySelector('[data-slot="form-error"]')?.textContent).toBe(
      "Yanıtlarınız gönderilemedi. Lütfen yeniden deneyin.",
    );
    expect(doc.querySelector('[data-slot="form-privacy"]')?.textContent).toBe(
      "Yanıtlarınızı nasıl kullanıyoruz",
    );
  });

  it("needs no interaction runtime for its fields", () => {
    const html = renderSurface(section(), { media: ON });
    expect(html).not.toContain("data-ch-model");
    expect(html).not.toContain("ch-noscript");
    // only the form module (P7e), which enhances the post; the fields work without it
    expect(html.split("<script").length - 1).toBe(1);
    expect(html).toContain(`<script type="module" src="${clientModule("form").path}">`);
  });
});

/** RFC-0056 §3: a published page of a site with `agents.webmcp` on. */
const TOOLS: MediaContext = {
  forms: {
    node: "page_contact01",
    on: true,
    tools: { names: new Map([["sec_contact01:f", "contact_form"]]), site: "Acme" },
  },
};

describe("Form as a WebMCP tool (RFC-0056 §3)", () => {
  const heading = { id: "h", component: "Heading", props: { text: "Write to us", level: 2 } };
  it("names and describes the form, and each field by its help or label", () => {
    const doc = parse(
      renderSurface(
        {
          ...section(),
          components: [
            ...section().components.map((c) =>
              c.id === "f" ? { ...c, children: ["h", ...(c.children ?? [])] } : c,
            ),
            heading,
          ],
        } as unknown as SurfaceSection,
        { media: TOOLS },
      ),
    );
    const form = doc.querySelector("form");
    expect(form?.getAttribute("toolname")).toBe("contact_form");
    expect(form?.getAttribute("tooldescription")).toBe(
      "Write to us: Send a message to Acme. The reader reviews the answers and sends the form.",
    );
    const said = (s: string) =>
      [...doc.querySelectorAll(s)].map((el) => el.getAttribute("toolparamdescription"));
    expect(said('[name="email"]')).toEqual(["Email"]);
    expect(said('[name="message"]')).toEqual(["Message"]);
    expect(said('[name="reply"]')).toEqual(["Reply by", "Reply by"]);
    expect(said('[name="topics"]')).toEqual(["About", "About"]);
    expect(said('[name="call"]')).toEqual(["Call me"]);
    // every named control of the form is described: the trap is not one of them
    const bare = [...(form?.querySelectorAll("[name]") ?? [])].filter(
      (el) => el.getAttribute("name") !== "_form" && !el.hasAttribute("toolparamdescription"),
    );
    expect(bare).toEqual([]);
  });

  it("keeps a newsletter's consent box out of the tool's parameters (invariant 3)", () => {
    const doc = parse(
      renderSurface(
        {
          ...section(),
          components: [
            { id: "root", component: "Stack", children: ["f"] },
            {
              id: "f",
              component: "Form",
              props: { ...FORM, purpose: "newsletter" },
              children: ["email"],
            },
            FIELDS[0],
          ],
        } as SurfaceSection,
        { media: TOOLS },
      ),
    );
    expect(doc.querySelector("form")?.getAttribute("toolname")).toBe("contact_form");
    const box = doc.querySelector('[data-slot="form-consent"] input');
    // unnamed while the Form is a tool: `form.2.js` sends `_consent` from `data-ch-consent`
    expect(box?.hasAttribute("name")).toBe(false);
    expect(box?.hasAttribute("data-ch-consent")).toBe(true);
    expect(box?.hasAttribute("required")).toBe(true);
    expect(box?.hasAttribute("toolparamdescription")).toBe(false);
  });

  it("never submits itself: personal data, a redirect or any RFC-0053 purpose", () => {
    for (const props of [{}, { redirect: "/thanks" }, { purpose: "feedback" }])
      expect(draw(TOOLS, props).querySelector("form")?.hasAttribute("toolautosubmit")).toBe(false);
  });

  it("draws nothing of WebMCP without the setting, while forms are off, or for a Form it does not name", () => {
    const plain = renderSurface(section(), { media: ON });
    expect(plain).not.toContain("tool");
    const off = renderSurface(section(), {
      media: { forms: { ...TOOLS.forms, on: false } } as MediaContext,
    });
    expect(off).not.toContain("toolname");
    expect(off).not.toContain("toolparamdescription");
    const other = renderSurface(section(), {
      media: {
        forms: { ...TOOLS.forms, tools: { names: new Map(), site: "Acme" } },
      } as MediaContext,
    });
    expect(other).not.toContain("toolname");
  });
});
