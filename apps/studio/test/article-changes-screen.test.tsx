/**
 * RFC-0058 E5 on screen: the article editor opened on an article that changed since the person's
 * marker in this browser shows the banner (counts, since when, by whom, per browser), a "Changed"
 * badge on the changed field and marks on the changed blocks; "Next change" goes to them and
 * "Mark as seen" clears them and rewrites the marker. Nothing on a first visit.
 */
import type { BodyBlock, ContentEntry } from "@cloudhal/core-contracts";
import { TooltipProvider } from "@cloudhal/ui";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildMarker, SEEN_PREFIX, seenStore } from "../src/lib/seen-marks.ts";
import { configureLive } from "../src/lib/use-live.ts";
import { ArticleEditorPage } from "../src/routes/ArticleEditorPage.tsx";
import { ACTOR_IDS, INSTANCE, meFor, on, type Route, serve, wrap } from "./roles-fixtures.tsx";
import { entry, taxonomyRoutes } from "./taxonomy-fixtures.ts";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useParams: () => ({ siteId: "site_1", entryId: "entry_1" }),
  useNavigate: () => vi.fn(),
  useSearch: () => ({}),
}));
vi.mock("../src/components/EditorPreview.tsx", () => ({ EditorPreview: () => null }));

const SELF = ACTOR_IDS.editor;
const AGENT = { kind: "agent" as const, id: "agk_claude0001", name: "Claude" };
const blk = (n: number) => `blk_block${String(n).padStart(4, "0")}`;
const block = (n: number, hash: string, by?: BodyBlock["by"]): BodyBlock => ({
  id: blk(n),
  hash: hash.repeat(64),
  ...(by ? { by } : {}),
});
const body = (blocks: BodyBlock[]): ContentEntry["body"] => ({
  format: "markdown",
  value: "First block.\n\nSecond block.\n\nThird block.\n",
  blocks,
});
const OLD = entry({ title: "Old", body: body([block(0, "a"), block(1, "b"), block(2, "c")]) });
const NOW = entry({
  title: "Ferries",
  rev: 5,
  body: body([block(0, "a"), block(1, "d", AGENT), block(2, "c")]),
});

const store = () => seenStore(localStorage, SELF, "site_1");

/** The taxonomy fixtures' exact URLs, then `/api/me`, the instance and the lobby at `presence`. */
function routes(): Route[] {
  const table: Record<string, unknown> = taxonomyRoutes({
    "/api/sites/site_1/entries/entry_1": NOW,
  });
  return [
    on("GET", "/api/me", { status: 200, body: meFor("editor") }),
    on("GET", "/api/instance", { status: 200, body: INSTANCE }),
    on("GET", "/api/sites/site_1/live", {
      status: 200,
      body: { live: "presence", seq: 1, nodes: [], runs: [], pollMs: 15_000 },
    }),
    (url) => (url in table ? { status: 200, body: table[url] } : undefined),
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

const page = () => render(wrap(<TooltipProvider>{<ArticleEditorPage />}</TooltipProvider>));

describe("changed since your last visit in the article editor", { timeout: 45_000 }, () => {
  it("shows the banner, the field badge and the block marks, and clears them", async () => {
    store().write("entry", "entry_1", await buildMarker(OLD));
    serve(...routes());
    page();
    const banner = await screen.findByTestId("changed-since", {}, { timeout: 15_000 });
    expect(banner).toHaveTextContent("Changed since your last visit, now");
    expect(banner).toHaveTextContent("1 block of the body and 1 field changed.");
    expect(banner).toHaveTextContent("Blocks changed by Claude.");
    expect(banner).toHaveTextContent("Studio remembers what you've seen in this browser only.");
    // The title is the changed field; its badge sits beside its label.
    const title = document.querySelector('[data-live-field="title"]') as HTMLElement;
    expect(within(title).getByText("Changed")).toBeInTheDocument();
    // The body editor marks the changed block, by place (the stored index and editor agree).
    await waitFor(() => expect(document.querySelectorAll(".ch-changed")).toHaveLength(1), {
      timeout: 15_000,
    });
    const mark = document.querySelector(".ch-changed") as HTMLElement;
    expect(mark).toHaveTextContent("Second block.");
    expect(mark).toHaveAttribute("aria-description", "Changed since your last visit");

    fireEvent.click(within(banner).getByRole("button", { name: "Next change" }));
    expect(scrolled).toEqual([title]);
    fireEvent.click(within(banner).getByRole("button", { name: "Next change" }));
    await waitFor(() => expect(scrolled.at(-1)).toHaveTextContent("Second block."));

    fireEvent.click(within(banner).getByRole("button", { name: "Mark as seen" }));
    await waitFor(() => expect(screen.queryByTestId("changed-since")).toBeNull());
    expect(document.querySelector("[data-field-changed]")).toBeNull();
    await waitFor(() => expect(document.querySelectorAll(".ch-changed")).toHaveLength(0));
    await waitFor(() => expect(store().read("entry", "entry_1")?.rev).toBe(5));
  });

  it("shows nothing on a first visit, and remembers this one", async () => {
    serve(...routes());
    page();
    await screen.findByDisplayValue("Ferries", {}, { timeout: 15_000 });
    await waitFor(() => expect(store().read("entry", "entry_1")?.rev).toBe(5), {
      timeout: 15_000,
    });
    expect(screen.queryByTestId("changed-since")).toBeNull();
    expect(document.querySelector("[data-field-changed]")).toBeNull();
  });
});
