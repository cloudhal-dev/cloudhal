/**
 * RFC-0058 E9 on screen: a run's page proposals in the run review. One card per page with a row
 * per part (`proposalMarks`), stale parts named and not tickable, Forms kept for a person without
 * `forms:write`, "Preview result" through `POST …/preview` with the ticked parts, and the footer
 * that decides each proposal once: `accept {components}` naming the ticked parts, or `reject`. A
 * proposal that grew stops Apply and comes back with its new part ticked; a 409 reads the run
 * again.
 */
import { TooltipProvider } from "@cloudhal/ui";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Me } from "../src/lib/api.ts";
import { configureLive } from "../src/lib/use-live.ts";
import { RunReviewPage } from "../src/routes/RunReviewPage.tsx";
import { bodyOf, INSTANCE, meFor, on, type Reply, serve, wrap } from "./roles-fixtures.tsx";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useParams: () => ({ siteId: "site_1", runId: "run_review0001" }),
  useNavigate: () => vi.fn(),
  useSearch: () => ({}),
}));

beforeEach(() => configureLive({ WebSocket: undefined, EventSource: undefined }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const S = "/api/sites/site_1";
const PP = `${S}/page-proposals`;

const surface = (id: string, components: unknown[]) => ({ id, kind: "surface", components });
const contactForm = (label: string) =>
  surface("sec_form", [
    { id: "root", component: "Stack", children: ["f1"] },
    { id: "f1", component: "Form", props: { purpose: "contact" }, children: ["email"] },
    { id: "email", component: "TextField", props: { name: "email", label, kind: "email" } },
  ]);

const HOME = {
  id: "page_home",
  siteId: "site_1",
  rev: 4,
  path: "/",
  title: "Home",
  sections: [surface("sec_srf", [{ id: "root", component: "Stack", children: [] }])],
};
const HOME_AFTER = {
  ...HOME,
  title: "Welcome home",
  sections: [
    surface("sec_srf", [
      { id: "root", component: "Stack", children: ["t2"] },
      { id: "t2", component: "Text" },
    ]),
  ],
};
const CONTACT = {
  id: "page_contact",
  siteId: "site_1",
  rev: 7,
  path: "/contact",
  title: "Contact",
  sections: [contactForm("Email")],
};
const CONTACT_AFTER = { ...CONTACT, title: "Write to us", sections: [contactForm("Your email")] };

const component = (id: string, sectionId: string, componentId: string) => ({
  id,
  kind: "component",
  sectionId,
  componentId,
  ops: 1,
});
const TITLE = { id: "p:title", kind: "page", field: "title", ops: 1 };
const HOME_PARTS = [
  TITLE,
  component("c:sec_srf/t2", "sec_srf", "t2"),
  { id: "s:sec_gone", kind: "section", sectionId: "sec_gone", ops: 1 },
];
const CONTACT_PARTS = [TITLE, component("c:sec_form/email", "sec_form", "email")];

const proposal = (id: string, nodeId: string) => ({
  id,
  siteId: "site_1",
  nodeId,
  baseRev: 3,
  actor: { kind: "agent", id: "agk_writer0001", name: "Writer" },
  landing: "run_branch",
  runId: "run_review0001",
  status: "open",
  createdAt: "2026-12-12T09:00:00Z",
});

interface World {
  homeParts: unknown[];
  me: Me;
  accept: (id: string) => Reply;
}

const decided = (id: string, nodeId: string, status: string): Reply => ({
  status: 200,
  body: { proposal: { ...proposal(id, nodeId), status }, page: HOME, snapshot: {} },
});

function mount(over: Partial<World> = {}) {
  const world: World = {
    homeParts: HOME_PARTS,
    me: meFor("editor"),
    accept: (id) => decided(id, "page_home", id === "pp_home" ? "partial" : "accepted"),
    ...over,
  };
  const fetch = serve(
    on("GET", "/api/me", () => ({ status: 200, body: world.me })),
    on("GET", "/api/instance", { status: 200, body: INSTANCE }),
    on("GET", `${S}/live`, {
      status: 200,
      body: {
        live: "coordination",
        seq: 1,
        nodes: [],
        runs: [{ runId: "run_review0001", label: "Spring edit" }],
        pollMs: 15_000,
      },
    }),
    on("GET", `${S}/proposals`, {
      status: 200,
      body: { items: [], runs: { ids: ["run_review0001"], truncated: false } },
    }),
    on("GET", PP, () => ({
      status: 200,
      body: {
        items: [
          {
            proposal: proposal("pp_home", "page_home"),
            components: world.homeParts,
            stale: ["s:sec_gone"],
          },
          { proposal: proposal("pp_contact", "page_contact"), components: CONTACT_PARTS },
        ],
        runs: { ids: ["run_review0001"], truncated: false },
      },
    })),
    on("GET", `${S}/pages/page_home`, { status: 200, body: HOME }),
    on("GET", `${S}/pages/page_contact`, { status: 200, body: CONTACT }),
    on("POST", `${PP}/pp_home/preview`, () => ({
      status: 200,
      body: { components: world.homeParts, stale: ["s:sec_gone"], page: HOME_AFTER },
    })),
    on("POST", `${PP}/pp_contact/preview`, {
      status: 200,
      body: { components: CONTACT_PARTS, stale: [], page: CONTACT_AFTER },
    }),
    on("POST", `${S}/pages/page_home/preview`, {
      status: 200,
      body: { html: "<p>Welcome home</p>" },
    }),
    on("POST", `${PP}/pp_home/accept`, () => world.accept("pp_home")),
    on("POST", `${PP}/pp_contact/accept`, () => world.accept("pp_contact")),
    on("POST", `${PP}/pp_contact/reject`, {
      status: 200,
      body: { proposal: { ...proposal("pp_contact", "page_contact"), status: "rejected" } },
    }),
  );
  render(wrap(<TooltipProvider>{<RunReviewPage />}</TooltipProvider>));
  return { fetch, world };
}

const card = (id: string) => document.querySelector(`[data-review-page="${id}"]`) as HTMLElement;
const part = (proposalId: string, id: string) =>
  card(proposalId).querySelector(`[data-review-part="${id}"]`) as HTMLElement;
const box = (proposalId: string, id: string) => within(part(proposalId, id)).getByRole("checkbox");
const decisions = (fetch: ReturnType<typeof serve>) =>
  fetch.mock.calls
    .filter(([u, i]) => {
      const url = String(u);
      return (
        (i as RequestInit | undefined)?.method === "POST" &&
        (url.endsWith("/accept") || url.endsWith("/reject"))
      );
    })
    .map(([u]) => String(u).replace(/^https?:\/\/[^/]+/, ""));

async function opened() {
  await waitFor(() => expect(card("pp_home")?.textContent).toContain("Home"));
  await waitFor(() => expect(part("pp_home", "p:title")).toBeTruthy());
  await waitFor(() => expect(part("pp_contact", "p:title")).toBeTruthy());
  await waitFor(() => expect(box("pp_home", "p:title")).toBeChecked());
}

describe("the run review's pages", () => {
  it("shows a card per page, its parts ticked, the stale part named and not tickable", async () => {
    mount();
    expect(await screen.findByRole("heading", { name: "Review: Spring edit" })).toBeInTheDocument();
    await opened();
    expect(part("pp_home", "p:title").textContent).toContain("Change the page title");
    expect(box("pp_home", "c:sec_srf/t2")).toBeChecked();
    expect(box("pp_home", "s:sec_gone")).not.toBeChecked();
    expect(box("pp_home", "s:sec_gone")).toHaveAttribute("aria-disabled", "true");
    expect(part("pp_home", "s:sec_gone").textContent).toContain(
      "Someone changed this part of the page after the agent read it.",
    );
    expect(within(card("pp_home")).getByText("2 of 2 ticked")).toBeInTheDocument();
    expect(
      within(card("pp_home")).getByRole("link", { name: "Open Home in the editor" }),
    ).toHaveAttribute("href", "/sites/site_1/pages/page_home");
    // The overview counts pages; the footer too.
    expect(screen.getByRole("columnheader", { name: "Page" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Accept 4 of 4" })).toBeEnabled();
  });

  it("decides each page once: accept naming the ticked parts, or reject", async () => {
    const { fetch } = mount();
    await opened();
    fireEvent.click(within(part("pp_home", "p:title")).getByText("Change the page title"));
    await waitFor(() => expect(box("pp_home", "p:title")).not.toBeChecked());
    fireEvent.click(within(card("pp_contact")).getByRole("button", { name: "Accept none" }));
    fireEvent.click(await screen.findByRole("button", { name: "Accept 1 of 4" }));
    await waitFor(() =>
      expect(decisions(fetch)).toEqual([`${PP}/pp_home/accept`, `${PP}/pp_contact/reject`]),
    );
    expect(bodyOf(fetch, "POST", `${PP}/pp_home/accept`)).toEqual({
      components: ["c:sec_srf/t2"],
    });
    expect(await screen.findByText("2 pages decided")).toBeInTheDocument();
  });

  it("names every tickable part when all are ticked, never the stale one", async () => {
    const { fetch } = mount({ accept: (id) => decided(id, "page_home", "accepted") });
    await opened();
    fireEvent.click(await screen.findByRole("button", { name: "Accept 4 of 4" }));
    await waitFor(() => expect(decisions(fetch)).toHaveLength(2));
    expect(bodyOf(fetch, "POST", `${PP}/pp_home/accept`)).toEqual({
      components: ["p:title", "c:sec_srf/t2"],
    });
    expect(bodyOf(fetch, "POST", `${PP}/pp_contact/accept`)).toEqual({
      components: ["p:title", "c:sec_form/email"],
    });
  });

  it("keeps Forms for a person without forms:write, and never sends their parts", async () => {
    const editor = meFor("editor");
    const me = { ...editor, scopes: (editor.scopes ?? []).filter((s) => s !== "forms:write") };
    const { fetch } = mount({ me, accept: (id) => decided(id, "page_home", "partial") });
    await opened();
    await waitFor(() =>
      expect(part("pp_contact", "c:sec_form/email")).toHaveAttribute("data-blocked", "forms"),
    );
    expect(box("pp_contact", "c:sec_form/email")).not.toBeChecked();
    expect(box("pp_contact", "c:sec_form/email")).toHaveAttribute("aria-disabled", "true");
    expect(within(card("pp_contact")).getByText("Form kept")).toBeInTheDocument();
    expect(card("pp_contact").textContent).toContain(
      "Parts that add or change reader forms are kept as they are",
    );
    fireEvent.click(await screen.findByRole("button", { name: "Accept 3 of 3" }));
    await waitFor(() => expect(decisions(fetch)).toHaveLength(2));
    expect(bodyOf(fetch, "POST", `${PP}/pp_contact/accept`)).toEqual({ components: ["p:title"] });
  });

  it("previews the page with the ticked parts", async () => {
    const { fetch } = mount();
    await opened();
    fireEvent.click(within(part("pp_home", "p:title")).getByText("Change the page title"));
    await waitFor(() => expect(box("pp_home", "p:title")).not.toBeChecked());
    fireEvent.click(
      within(card("pp_home")).getByRole("button", {
        name: "Preview Home with the ticked changes",
      }),
    );
    expect(await screen.findByRole("dialog", { name: "Result: Home" })).toBeInTheDocument();
    await waitFor(() =>
      expect(
        fetch.mock.calls.some(
          ([u, i]) =>
            String(u).endsWith(`${PP}/pp_home/preview`) &&
            String((i as RequestInit).body).includes("c:sec_srf/t2"),
        ),
      ).toBe(true),
    );
    expect(bodyOf(fetch, "POST", `${S}/pages/page_home/preview`)).toMatchObject({
      title: "Welcome home",
    });
    expect(decisions(fetch)).toEqual([]);
  });

  it("stops Apply when a page proposal grew, and shows its new part ticked", async () => {
    const { fetch, world } = mount();
    await opened();
    fireEvent.click(within(part("pp_home", "p:title")).getByText("Change the page title"));
    await waitFor(() => expect(box("pp_home", "p:title")).not.toBeChecked());
    world.homeParts = [...HOME_PARTS, { id: "p:seo", kind: "page", field: "seo", ops: 1 }];
    fireEvent.click(await screen.findByRole("button", { name: "Accept 3 of 4" }));
    expect(
      await screen.findByText(/The run added changes while you were reviewing/),
    ).toBeInTheDocument();
    expect(decisions(fetch)).toEqual([]);
    await waitFor(() => expect(part("pp_home", "p:seo")).toBeTruthy());
    await waitFor(() => expect(box("pp_home", "p:seo")).toBeChecked());
    expect(box("pp_home", "p:title")).not.toBeChecked();
  });

  it("reads the run again after a 409, and reports the page as not decided", async () => {
    const { fetch } = mount({
      accept: (id) =>
        id === "pp_home"
          ? { status: 409, body: { error: "proposal_decided", message: "Decided already." } }
          : decided(id, "page_contact", "accepted"),
    });
    await opened();
    const reads = () =>
      fetch.mock.calls.filter(
        ([u, i]) =>
          String(u).includes("/page-proposals?") &&
          (i as RequestInit | undefined)?.method !== "POST",
      ).length;
    const before = reads();
    fireEvent.click(await screen.findByRole("button", { name: "Accept 4 of 4" }));
    expect(await screen.findByText("1 page was not decided")).toBeInTheDocument();
    expect(await screen.findByText("1 page decided")).toBeInTheDocument();
    await waitFor(() => expect(reads()).toBeGreaterThanOrEqual(before + 2));
  });
});
