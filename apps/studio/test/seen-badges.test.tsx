/**
 * RFC-0058 E4 on screen: the Pages and Articles lists' "Changed" badge on a row whose `rev`
 * differs from the person's seen marker in this browser; none without a marker, at the same
 * `rev`, at the `off` live level, or for another person's markers.
 */
import type { Page, Site } from "@cloudhal/core-contracts";
import { Toasty, TooltipProvider } from "@cloudhal/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../src/i18n/index.tsx";
import { SEEN_PREFIX, seenStore } from "../src/lib/seen-marks.ts";
import { configureLive } from "../src/lib/use-live.ts";
import { ArticlesPage } from "../src/routes/ArticlesPage.tsx";
import { PagesPage } from "../src/routes/PagesPage.tsx";
import {
  ACTOR_IDS,
  INSTANCE,
  meFor,
  on,
  type Reply,
  type Route,
  serve,
} from "./roles-fixtures.tsx";
import { entry } from "./taxonomy-fixtures.ts";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useParams: () => ({ siteId: "site_1" }),
  useNavigate: () => vi.fn(),
  useSearch: () => ({}),
}));

beforeEach(() => {
  // The lobby polls its roll-up: no sockets in happy-dom's place.
  configureLive({ WebSocket: undefined, EventSource: undefined });
  clearSeen();
});

afterEach(() => {
  configureLive(null);
  cleanup();
  clearSeen();
  vi.unstubAllGlobals();
});

function clearSeen() {
  for (const key of Object.keys(localStorage))
    if (key.startsWith(SEEN_PREFIX)) localStorage.removeItem(key);
}

function wrap(children: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <I18nProvider initialLocale="en">
      <QueryClientProvider client={qc}>
        <TooltipProvider>
          <Toasty>{children}</Toasty>
        </TooltipProvider>
      </QueryClientProvider>
    </I18nProvider>
  );
}

const SITE: Site = {
  schemaVersion: 1,
  id: "site_1",
  projectId: "proj_1",
  name: "Demo",
  slug: "demo",
  defaultLocale: "en",
  locales: ["en"],
  domains: [],
  pageIds: ["page_1", "page_2"],
  theme: { name: "blog" },
  rev: 1,
  createdAt: "2026-10-08T08:00:00Z",
  updatedAt: "2026-10-08T08:00:00Z",
};

const page = (id: string, title: string, rev: number): Page => ({
  schemaVersion: 1,
  id,
  siteId: "site_1",
  path: `/${title.toLowerCase()}`,
  title,
  locale: "en",
  status: "draft",
  sections: [],
  rev,
  createdAt: "2026-10-08T08:00:00Z",
  updatedAt: "2026-10-08T08:00:00Z",
});

const PRESENCE: Reply = {
  status: 200,
  body: { live: "presence", seq: 1, nodes: [], runs: [], pollMs: 15_000 },
};
const OFF: Reply = { status: 409, body: { error: "live_off", message: "off" } };

function routes(lobby: Reply): Route[] {
  return [
    on("GET", "/api/me", { status: 200, body: meFor("editor") }),
    on("GET", "/api/instance", { status: 200, body: INSTANCE }),
    on("GET", "/api/sites/site_1", { status: 200, body: SITE }),
    on("GET", "/api/sites/site_1/live", lobby),
    on("GET", "/api/sites/site_1/pages", {
      status: 200,
      body: [page("page_1", "About", 4), page("page_2", "Contact", 2)],
    }),
    on("GET", "/api/sites/site_1/entries", {
      status: 200,
      body: [
        entry({ id: "entry_a", title: "Ferries", rev: 3 }),
        entry({ id: "entry_b", title: "Harbours", rev: 3 }),
      ],
    }),
  ];
}

const marker = (rev: number) => ({ rev, updatedAt: "2026-10-08T08:00:00Z", parts: {} });

function seed(person: string = ACTOR_IDS.editor) {
  const store = seenStore(localStorage, person, "site_1");
  store.write("page", "page_1", marker(3));
  store.write("page", "page_2", marker(2));
  store.write("entry", "entry_a", marker(2));
}

const rowOf = (title: string) => screen.getByText(title).closest("tr") as HTMLElement;
const badgeIn = (title: string) => rowOf(title).querySelector('[data-testid="row-changed"]');

const lobbyAsked = (fetch: ReturnType<typeof serve>) =>
  waitFor(() =>
    expect(fetch.mock.calls.some(([u]) => String(u).endsWith("/api/sites/site_1/live"))).toBe(true),
  );

describe("Changed badges in the lists", { timeout: 45_000 }, () => {
  it("marks a page whose rev moved on since the person's marker", async () => {
    seed();
    serve(...routes(PRESENCE));
    render(wrap(<PagesPage />));
    await screen.findByText("About", {}, { timeout: 15_000 });
    await waitFor(() => expect(badgeIn("About")).not.toBeNull(), { timeout: 15_000 });
    expect(badgeIn("About")).toHaveTextContent("Changed");
    expect(badgeIn("Contact")).toBeNull();
  });

  it("marks an article whose rev moved on, and none without a marker", async () => {
    seed();
    serve(...routes(PRESENCE));
    render(wrap(<ArticlesPage />));
    await screen.findByText("Ferries", {}, { timeout: 15_000 });
    await waitFor(() => expect(badgeIn("Ferries")).not.toBeNull(), { timeout: 15_000 });
    expect(badgeIn("Harbours")).toBeNull();
  });

  it("draws nothing at the off level", async () => {
    seed();
    const fetch = serve(...routes(OFF));
    render(wrap(<PagesPage />));
    await screen.findByText("About", {}, { timeout: 15_000 });
    await lobbyAsked(fetch);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId("row-changed")).toBeNull();
  });

  it("reads only the person's own markers", async () => {
    seed("user_someone01");
    const fetch = serve(...routes(PRESENCE));
    render(wrap(<PagesPage />));
    await screen.findByText("About", {}, { timeout: 15_000 });
    await lobbyAsked(fetch);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId("row-changed")).toBeNull();
  });
});
