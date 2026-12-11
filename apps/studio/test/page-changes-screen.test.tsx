/**
 * RFC-0058 E6 on screen: the page editor opened on a page that changed since the person's marker
 * in this browser shows the banner (counts, new and removed sections by name, since when, by
 * whom, per browser), "Changed" and "New" badges on the section cards, the title's and SEO
 * title's badges and the changed block's mark in its rich-text section's editor; "Next change"
 * goes to them and "Mark as seen" clears them and rewrites the marker. Nothing on a first visit.
 */
import type { Site } from "@cloudhal/core-contracts";
import { TooltipProvider } from "@cloudhal/ui";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildMarker, SEEN_PREFIX, seenStore } from "../src/lib/seen-marks.ts";
import { configureLive } from "../src/lib/use-live.ts";
import { PageEditorPage } from "../src/routes/PageEditorPage.tsx";
import { HERO, IMAGE, LIST, NOW, OLD, TEXT } from "./page-changes-fixtures.ts";
import { ACTOR_IDS, INSTANCE, meFor, on, type Route, serve, wrap } from "./roles-fixtures.tsx";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useParams: () => ({ siteId: "site_1", pageId: "page_1" }),
  useNavigate: () => vi.fn(),
  useSearch: () => ({}),
}));
vi.mock("../src/components/EditorPreview.tsx", () => ({ EditorPreview: () => null }));

const SELF = ACTOR_IDS.editor;
const SITE: Site = {
  schemaVersion: 1,
  id: "site_1",
  projectId: "proj_1",
  name: "Demo",
  slug: "demo",
  defaultLocale: "en",
  locales: ["en"],
  domains: [{ hostname: "example.com", primary: true }],
  pageIds: ["page_1"],
  theme: { name: "blog" },
  rev: 1,
  createdAt: "2026-10-08T08:00:00Z",
  updatedAt: "2026-10-08T08:00:00Z",
};

const store = () => seenStore(localStorage, SELF, "site_1");

function routes(): Route[] {
  return [
    on("GET", "/api/me", { status: 200, body: meFor("editor") }),
    on("GET", "/api/instance", { status: 200, body: INSTANCE }),
    on("GET", "/api/sites/site_1/live", {
      status: 200,
      body: { live: "presence", seq: 1, nodes: [], runs: [], pollMs: 15_000 },
    }),
    on("GET", "/api/sites/site_1", { status: 200, body: SITE }),
    on("GET", "/api/sites/site_1/pages/page_1", { status: 200, body: NOW }),
  ];
}

const scrolled: Element[] = [];
beforeEach(() => {
  configureLive({ WebSocket: undefined, EventSource: undefined });
  for (const key of Object.keys(localStorage))
    if (key.startsWith(SEEN_PREFIX)) localStorage.removeItem(key);
  scrolled.length = 0;
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this);
  };
});

afterEach(() => {
  configureLive(null);
  cleanup();
  vi.unstubAllGlobals();
});

const open = () => render(wrap(<TooltipProvider>{<PageEditorPage />}</TooltipProvider>));
const card = (id: string) => document.getElementById(`section-${id}`) as HTMLElement;

describe("changed since your last visit in the page editor", { timeout: 45_000 }, () => {
  it("shows the banner, the badges and the block mark, and clears them", async () => {
    store().write("page", "page_1", await buildMarker(OLD));
    serve(...routes());
    open();
    const banner = await screen.findByTestId("changed-since", {}, { timeout: 15_000 });
    expect(banner).toHaveTextContent("Changed since your last visit, now");
    expect(banner).toHaveTextContent("2 sections and 2 fields changed.");
    expect(banner).toHaveTextContent("1 section is new.");
    expect(banner).toHaveTextContent("1 section was removed: Hero “Old offer”.");
    expect(banner).toHaveTextContent("Blocks changed by Claude.");
    expect(banner).toHaveTextContent("Studio remembers what you've seen in this browser only.");
    // The section cards: changed, changed, as before, new.
    expect(within(card(HERO)).getByTestId("section-changed")).toHaveTextContent("Changed");
    expect(within(card(TEXT)).getByTestId("section-changed")).toHaveTextContent("Changed");
    expect(within(card(IMAGE)).queryByTestId("section-changed")).toBeNull();
    expect(within(card(LIST)).getByTestId("section-changed")).toHaveTextContent("New");
    // The title and the SEO title get the field badge.
    expect(document.querySelector('[data-field-changed="title"]')).not.toBeNull();
    expect(document.querySelector('[data-field-changed="seo.title"]')).not.toBeNull();
    expect(document.querySelector('[data-field-changed="seo.description"]')).toBeNull();
    // The rich-text section's editor marks its changed block, by place.
    await waitFor(() => expect(card(TEXT).querySelectorAll(".ch-changed")).toHaveLength(1), {
      timeout: 15_000,
    });
    const mark = card(TEXT).querySelector(".ch-changed") as HTMLElement;
    expect(mark).toHaveTextContent("Second block, again.");
    expect(mark).toHaveAttribute("aria-description", "Changed since your last visit");

    const next = () => fireEvent.click(within(banner).getByRole("button", { name: "Next change" }));
    next();
    expect(scrolled.at(-1)).toBe(document.querySelector('[data-live-field="title"]'));
    next();
    expect(scrolled.at(-1)).toBe(document.querySelector('[data-live-field="seo.title"]'));
    next();
    expect(scrolled.at(-1)).toBe(card(HERO));
    expect(card(HERO).contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.tagName).toBe("H3");
    next();
    await waitFor(() => expect(scrolled.at(-1)).toHaveTextContent("Second block, again."));

    fireEvent.click(within(banner).getByRole("button", { name: "Mark as seen" }));
    await waitFor(() => expect(screen.queryByTestId("changed-since")).toBeNull());
    expect(screen.queryByTestId("section-changed")).toBeNull();
    expect(document.querySelector("[data-field-changed]")).toBeNull();
    await waitFor(() => expect(document.querySelectorAll(".ch-changed")).toHaveLength(0));
    await waitFor(() => expect(store().read("page", "page_1")?.rev).toBe(5));
  });

  it("shows nothing on a first visit, and remembers this one", async () => {
    serve(...routes());
    open();
    await screen.findByDisplayValue("Home page", {}, { timeout: 15_000 });
    await waitFor(() => expect(store().read("page", "page_1")?.rev).toBe(5), {
      timeout: 15_000,
    });
    expect(screen.queryByTestId("changed-since")).toBeNull();
    expect(screen.queryByTestId("section-changed")).toBeNull();
  });
});
