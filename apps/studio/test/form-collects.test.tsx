/**
 * RFC-0053 §6 (P7f-3): wherever a publish carrying a reader Form asks a person to approve it, the
 * card says what each Form collects — the site Publish dialog, a snapshot's publish and a pending
 * publish request on the Approvals page — with each kind counted, plural-correct in every language.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FormCollects, fieldKind } from "../src/components/FormCollects.tsx";
import { SitePublish } from "../src/components/SitePublish.tsx";
import { LOCALE_LIST, loadLocale, loadNamespace, translate } from "../src/i18n/index.tsx";
import type { Approval, FormCollect } from "../src/lib/api.ts";
import { ApprovalsPage } from "../src/routes/ApprovalsPage.tsx";
import { asRole, on, serve, wrap } from "./roles-fixtures.tsx";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => vi.fn(),
  useParams: () => ({ siteId: "site_1" }),
  useSearch: () => ({}),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const CONTACT: FormCollect = {
  nodeId: "page_contact01",
  nodeKind: "page",
  ref: "sec_contact0001:f",
  purpose: "contact",
  fields: [
    { name: "email", component: "TextField", kind: "email", required: true },
    { name: "phone", component: "TextField", kind: "tel", required: false },
    { name: "first", component: "TextField", required: true },
    { name: "last", component: "TextField", kind: "text", required: true },
  ],
};
const SENTENCE = "The contact form collects email address, phone number, and 2 text fields.";

describe("what a Form collects", () => {
  it("names each kind once with its count, in the order the sentence lists them", () => {
    render(
      wrap(
        <FormCollects
          forms={[
            CONTACT,
            {
              ...CONTACT,
              ref: "sec_rsvp00000001:r",
              purpose: "newsletter",
              fields: [
                { name: "ok", component: "Checkbox", required: true },
                { name: "note", component: "TextArea", required: false },
                { name: "day", component: "DateField", required: true },
              ],
            },
          ]}
        />,
      ),
    );
    const notice = screen.getByTestId("form-collects");
    expect(within(notice).getByText("This publish adds or changes 2 reader forms")).toBeTruthy();
    expect(within(notice).getByText(SENTENCE)).toBeInTheDocument();
    // a purpose this Studio does not know yet still reads as a sentence
    expect(
      within(notice).getByText("The form collects message box, date, and checkbox."),
    ).toBeInTheDocument();
  });

  it("knows every form field primitive", () => {
    const kinds = [
      ["TextField", "url"],
      ["TextArea"],
      ["NumberField"],
      ["DateField"],
      ["Select"],
      ["RadioGroup"],
      ["CheckboxGroup"],
      ["Checkbox"],
      ["Switch"],
    ].map(([component, kind]) =>
      fieldKind({
        name: "x",
        component: component as string,
        required: false,
        ...(kind ? { kind } : {}),
      }),
    );
    expect(kinds).toEqual([
      "link",
      "longText",
      "number",
      "date",
      "choice",
      "choice",
      "choices",
      "yesNo",
      "yesNo",
    ]);
    expect(fieldKind({ name: "x", component: "Rating", required: false })).toBe("field");
  });

  it("counts plural-correctly in every language", async () => {
    for (const locale of LOCALE_LIST) {
      await loadLocale(locale);
      await loadNamespace("forms", locale);
      for (const kind of ["email", "text", "yesNo"] as const) {
        const one = translate(locale, "forms.kind", { kind, count: 1 });
        expect(one, `${locale} ${kind} 1`).not.toMatch(/[0-9#{}]/);
        for (const count of [2, 5, 22, 101]) {
          const many = translate(locale, "forms.kind", { kind, count });
          // Arabic's and Hebrew's dual says "two" in a word
          if (new Intl.PluralRules(locale).select(count) === "two") {
            expect(many, `${locale} ${kind} ${count}`).not.toMatch(/[0-9#{}]/);
            continue;
          }
          expect(many, `${locale} ${kind} ${count}`).toContain(String(count));
          expect(many, `${locale} ${kind} ${count}`).not.toMatch(/[#{}]/);
        }
      }
      const title = translate(locale, "forms.title", { count: 3 });
      expect(title, `${locale} title`).toContain("3");
      const fields = translate(locale, "forms.kind", { kind: "email", count: 1 });
      expect(translate(locale, "forms.collects", { purpose: "quote", fields })).toContain(fields);
    }
  });
});

describe("where a publish carrying a Form asks a person", { timeout: 45_000 }, () => {
  it("the site Publish dialog loads what the Forms collect", async () => {
    const fetch = serve(
      ...asRole("owner"),
      on("GET", "/api/sites/site_1/pending/forms", { status: 200, body: { forms: [CONTACT] } }),
    );
    render(wrap(<SitePublish siteId="site_1" />));
    await waitFor(() =>
      expect(document.querySelector("[data-publish-mode]")).toHaveAttribute(
        "data-publish-mode",
        "publish",
      ),
    );
    // nothing is asked before the dialog opens
    expect(fetch.mock.calls.some(([u]) => String(u).includes("/pending/forms"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    const notice = await screen.findByTestId("form-collects");
    expect(within(notice).getByText("This publish adds or changes a reader form")).toBeTruthy();
    expect(within(notice).getByText(SENTENCE)).toBeInTheDocument();
  });

  it("the Approvals page shows it on a pending publish request", async () => {
    const request: Approval = {
      id: "appr_form",
      siteId: "site_1",
      tool: "publish",
      input: { siteId: "site_1" },
      actor: { kind: "agent", id: "agent_news01", name: "Newsroom editor" },
      prompt: "Publish to production?",
      status: "pending",
      canDecide: true,
      createdAt: "2026-12-06T10:00:00Z",
      expiresAt: "2099-12-07T10:00:00Z",
      forms: [CONTACT],
    };
    serve(
      ...asRole("owner"),
      on("GET", "/api/sites/site_1/approvals?status=pending", {
        status: 200,
        body: { items: [request] },
      }),
      on("GET", "/api/sites/site_1/approvals", { status: 200, body: { items: [request] } }),
    );
    const { container } = render(wrap(<ApprovalsPage />));
    const row = await waitFor(() => {
      const el = container.querySelector('[data-approval-id="appr_form"]');
      if (!el) throw new Error("no row");
      return el as HTMLElement;
    });
    const notice = await within(row).findByTestId("form-collects");
    expect(within(notice).getByText(SENTENCE)).toBeInTheDocument();
  });
});
