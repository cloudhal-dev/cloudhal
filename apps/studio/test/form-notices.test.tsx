/**
 * Site settings › Form notices (RFC-0053 §7, P8b): each Form purpose's notice per site language,
 * saved on the Site with its rev; a purpose emptied in every language loses its notice, a text over
 * 600 characters is held back, and the version the store gave is shown.
 */
import type { Site } from "@cloudhal/core-contracts";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FormNoticesSection } from "../src/components/FormNotices.tsx";
import {
  missingLanguages,
  noticesDirty,
  noticesOf,
  tooLong,
  withNotices,
} from "../src/lib/form-notices.ts";
import { asRole, bodyOf, on, type Route, serve, wrap } from "./roles-fixtures.tsx";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const SITE = {
  schemaVersion: 1,
  id: "site_1",
  projectId: "proj_1",
  name: "Site",
  slug: "site",
  defaultLocale: "en",
  locales: ["en", "es"],
  domains: [],
  pageIds: [],
  theme: { name: "blog" },
  forms: {
    privacy: "/privacy",
    notices: { contact: { version: 2, text: { en: "We answer and delete it." } } },
  },
  rev: 4,
  createdAt: "2026-10-18T10:00:00Z",
  updatedAt: "2026-10-18T10:00:00Z",
} as unknown as Site;

describe("the notices model", () => {
  it("reads, edits and writes the site's notices", () => {
    const texts = noticesOf(SITE);
    expect(texts.contact).toEqual({ en: "We answer and delete it." });
    expect(noticesDirty(SITE, texts)).toBe(false);
    expect(noticesDirty(SITE, { ...texts, contact: { en: " We answer and delete it. " } })).toBe(
      false,
    );
    expect(missingLanguages(texts, "contact", SITE.locales)).toEqual(["es"]);
    expect(missingLanguages(texts, "quote", SITE.locales)).toEqual([]);
    const next = withNotices(SITE, {
      ...texts,
      contact: { en: "", es: "" },
      rsvp: { en: " Only for the guest list. ", es: "" },
    });
    expect(next.forms).toEqual({
      privacy: "/privacy",
      notices: { rsvp: { version: 1, text: { en: "Only for the guest list." } } },
    });
    expect(
      withNotices({ forms: { notices: SITE.forms?.notices } }, { ...texts, contact: {} }),
    ).not.toHaveProperty("forms");
    expect(tooLong({ ...texts, quote: { en: "x".repeat(601) } })).toEqual(["quote"]);
  });
});

describe("Form notices", () => {
  const setup = () => {
    const [me] = asRole("owner");
    const fetch = serve(
      me as Route,
      on("GET", "/api/sites/site_1", { status: 200, body: SITE }),
      on("PUT", "/api/sites/site_1", (init) => ({
        status: 200,
        body: JSON.parse(String(init?.body)),
      })),
    );
    vi.stubGlobal("fetch", fetch);
    render(wrap(<FormNoticesSection siteId="site_1" />));
    return fetch;
  };

  it("edits a purpose's notice in another language and saves the site with its rev", async () => {
    const fetch = setup();
    const contact = await screen.findByTestId("form-notice-contact");
    expect(within(contact).getByText("Version 2")).toBeInTheDocument();
    expect(within(contact).getByText("No text yet in Spanish.")).toBeInTheDocument();
    expect(within(contact).getByRole("textbox")).toHaveValue("We answer and delete it.");
    // the language being edited
    fireEvent.click(screen.getByRole("combobox", { name: "Language" }));
    const spanish = await screen.findByRole("option", { name: "Spanish" });
    fireEvent.pointerDown(spanish, { pointerType: "mouse" });
    fireEvent.click(spanish);
    await waitFor(() => expect(within(contact).getByRole("textbox")).toHaveValue(""));
    fireEvent.change(within(contact).getByRole("textbox"), {
      target: { value: "Respondemos y lo borramos." },
    });
    expect(within(contact).queryByText("No text yet in Spanish.")).toBeNull();
    fireEvent.click(screen.getByTestId("form-notices-save"));
    await waitFor(() =>
      expect(bodyOf(fetch, "PUT", "/api/sites/site_1")).toMatchObject({
        rev: 4,
        forms: {
          privacy: "/privacy",
          notices: {
            contact: {
              version: 2,
              text: { en: "We answer and delete it.", es: "Respondemos y lo borramos." },
            },
          },
        },
      }),
    );
  });

  it("holds back a notice over 600 characters", async () => {
    const fetch = setup();
    const quote = await screen.findByTestId("form-notice-quote");
    fireEvent.change(within(quote).getByRole("textbox"), { target: { value: "x".repeat(601) } });
    expect(within(quote).getByText("601 of 600 characters")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("form-notices-save"));
    expect(await within(quote).findByText("Keep it to 600 characters.")).toBeInTheDocument();
    expect(fetch.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
  });
});
