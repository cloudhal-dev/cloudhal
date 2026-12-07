/**
 * RFC-0056 §3: a published Form as a WebMCP tool (`surfaces/form-tools.ts`): names unique on the
 * page within Chrome's 30 characters, descriptions within 500 and 150, the autosubmit rule
 * (invariant 2) as a pure function, and the check that keeps a field's help within the budget.
 */
import type { SurfaceComponent } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { FORM } from "../src/surfaces/catalog/specs/form.ts";
import {
  AUTOCOMPLETE_TOKENS,
  AUTOSUBMIT_PURPOSES,
  checkSurface,
  clipTool,
  createCatalog,
  FORM_PURPOSES,
  formAutoSubmits,
  formToolDescription,
  formToolNames,
  formToolParam,
  PERSONAL_AUTOCOMPLETE,
  TOOL_BUDGETS,
  toolText,
} from "../src/surfaces.ts";

const TOOL_NAME = /^[a-z][a-z0-9_]{0,29}$/;

describe("formToolNames", () => {
  it("names each Form by its component id, unique on the page", () => {
    const names = formToolNames([
      "sec_a:contact-form",
      "sec_b:contact-form",
      "sec_c:contact-form",
      "sec_c:rsvp",
    ]);
    expect([...names.values()]).toEqual([
      "contact_form",
      "contact_form_2",
      "contact_form_3",
      "rsvp",
    ]);
  });

  it("keeps every name within 30 characters, also when it needs a suffix", () => {
    const long = "a".repeat(41);
    const names = [
      ...formToolNames([`s1:${long}`, `s2:${long}`, `s3:x-${"b".repeat(39)}`]).values(),
    ];
    for (const n of names) expect(n).toMatch(TOOL_NAME);
    expect(new Set(names).size).toBe(3);
    expect(names[1]).toBe(`${"a".repeat(28)}_2`);
  });
});

describe("formToolDescription", () => {
  it("is the purpose's platform sentence with the Form's title, and says the reader sends it", () => {
    expect(
      formToolDescription({ purpose: "contact", site: "Acme  Studio", title: "Write to *us*" }),
    ).toBe(
      "Write to us: Send a message to Acme Studio. The reader reviews the answers and sends the form.",
    );
    for (const purpose of FORM_PURPOSES)
      expect(formToolDescription({ purpose, site: "Acme" })).toContain("Acme");
    expect(formToolDescription({ purpose: "newsletter", site: "" })).toBe(
      "Send this form to this site. The reader reviews the answers and sends the form.",
    );
  });

  it("stays within 500 characters with the longest title and site name the contracts allow", () => {
    const said = formToolDescription({
      purpose: "rsvp",
      site: "S".repeat(200),
      title: "T".repeat(300),
    });
    expect(said.length).toBeLessThanOrEqual(TOOL_BUDGETS.description);
    // the title is whole: only the site name is shortened
    expect(said).toContain("T".repeat(300));
  });
});

describe("formToolParam", () => {
  it("is the help, else the label, within 150 characters", () => {
    expect(formToolParam({ help: " We reply  here. ", label: "Email" })).toBe("We reply here.");
    expect(formToolParam({ help: "", label: "Email" })).toBe("Email");
    expect(formToolParam({})).toBe("");
    expect(formToolParam({ help: "x".repeat(200) })).toHaveLength(TOOL_BUDGETS.parameter);
  });

  it("never cuts a character in half", () => {
    expect(clipTool(`${"a".repeat(149)}😀`, 150)).toBe("a".repeat(149));
    expect(toolText("a\n\tb  c")).toBe("a b c");
  });
});

describe("formAutoSubmits (invariant 2)", () => {
  const search = ["search"];
  const query = { purpose: "search", fields: [{ kind: "text" }] };

  it("is never true for RFC-0053's purposes", () => {
    expect(AUTOSUBMIT_PURPOSES).toEqual([]);
    for (const purpose of FORM_PURPOSES)
      expect(formAutoSubmits({ purpose, fields: [{ kind: "text" }] })).toBe(false);
  });

  it("allows a search-like form with nothing personal, no consent and no redirect", () => {
    expect(formAutoSubmits(query, search)).toBe(true);
    expect(formAutoSubmits({ ...query, consent: true }, search)).toBe(false);
    expect(formAutoSubmits({ ...query, redirect: "/results" }, search)).toBe(false);
    for (const kind of ["email", "tel"])
      expect(formAutoSubmits({ ...query, fields: [{ kind }] }, search)).toBe(false);
  });

  it("treats every name, contact and address token as personal", () => {
    for (const token of PERSONAL_AUTOCOMPLETE) {
      expect(AUTOCOMPLETE_TOKENS).toContain(token);
      expect(formAutoSubmits({ ...query, fields: [{ autocomplete: token }] }, search)).toBe(false);
    }
    expect(formAutoSubmits({ ...query, fields: [{ autocomplete: "off" }] }, search)).toBe(true);
  });

  it("is no prop an agent can write", () => {
    const props = Object.keys(FORM.props.properties ?? {});
    expect(props.filter((p) => p.startsWith("tool"))).toEqual([]);
  });
});

describe("a field's help in a Form (RFC-0056 §3)", () => {
  const catalog = createCatalog({ name: "blog", major: 1 });
  const surface = (help: string) =>
    ({
      id: "sec_a",
      kind: "surface",
      catalog: "blog@1",
      components: [
        {
          id: "root",
          component: "Form",
          props: {
            purpose: "contact",
            submitLabel: "Send",
            successMessage: "Thanks.",
            privacyHref: "/privacy",
            toolautosubmit: true,
          },
          children: ["e"],
        },
        {
          id: "e",
          component: "TextField",
          props: { label: "Email", name: "email", kind: "email", help },
        },
      ] as SurfaceComponent[],
    }) as never;
  const messages = (help: string) => checkSurface(surface(help), catalog).issues;

  it("is refused past 150 characters, the agent's budget", () => {
    const over = messages("h".repeat(151)).filter((i) => i.path === "/components/1/props/help");
    expect(over).toHaveLength(1);
    expect(over[0]?.message).toContain("at most 150 characters");
    expect(messages("h".repeat(150)).filter((i) => i.path === "/components/1/props/help")).toEqual(
      [],
    );
  });

  it("and toolautosubmit is refused as a Form prop", () => {
    const [issue] = messages("ok").filter((i) => i.path === "/components/0/props/toolautosubmit");
    expect(issue?.message).toMatch(/^not a prop/);
  });
});
