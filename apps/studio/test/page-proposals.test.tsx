/**
 * RFC-0058 C6b on screen: an agent's page proposals in the page editor. Each part is marked in
 * place (added, changed, removed) with the agent's chip (who, for whom, mode, run), parts others
 * overtook are named, a proposal is accepted whole or part by part ("Accept 2 of 3"), rejected,
 * previewed with the chosen parts, waits for unsaved changes, words the server's refusal (and
 * `proposal_decided`, #626, with the list asked again), and the list follows the room (`changed`,
 * and #627's `notice {code: "proposal_filed"}`, with a 60 s poll behind it). A run's proposal links
 * to the run review (E9).
 */
import type { LiveFrame, LivePresence, Page } from "@cloudhal/core-contracts";
import { TooltipProvider } from "@cloudhal/ui";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PageProposalsCard } from "../src/components/page-proposals/PageProposalsCard.tsx";
import { ProposalMarks } from "../src/components/page-proposals/ProposalMarks.tsx";
import { useMarkContext } from "../src/components/page-proposals/useMarkContext.ts";
import {
  PROPOSALS_POLL_MS,
  usePageProposals,
} from "../src/components/page-proposals/usePageProposals.ts";
import type { DocListener } from "../src/lib/live-client.ts";
import type { LiveRoomState } from "../src/lib/use-live.ts";
import { bodyOf, on, type Route, serve, wrap } from "./roles-fixtures.tsx";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const PAGE = "page_home00001";
const BASE = "/api/sites/site_1/page-proposals";
const surface = (components: { id: string; component: string; children?: string[] }[]) => ({
  id: "sec_srf",
  kind: "surface",
  components,
});
const STORED = {
  id: PAGE,
  siteId: "site_1",
  rev: 4,
  path: "/",
  title: "Home",
  sections: [
    { id: "sec_hero", kind: "hero", heading: "Hello" },
    surface([
      { id: "root", component: "Stack", children: ["h1"] },
      { id: "h1", component: "Heading" },
    ]),
  ],
} as unknown as Page;
const PROPOSED = {
  ...STORED,
  sections: [
    { id: "sec_hero", kind: "hero", heading: "Welcome" },
    surface([
      { id: "root", component: "Stack", children: ["t2"] },
      { id: "t2", component: "Text" },
    ]),
  ],
} as unknown as Page;

const components = [
  { id: "s:sec_hero", kind: "section", sectionId: "sec_hero", ops: 1 },
  { id: "c:sec_srf/t2", kind: "component", sectionId: "sec_srf", componentId: "t2", ops: 1 },
  { id: "c:sec_srf/h1", kind: "component", sectionId: "sec_srf", componentId: "h1", ops: 1 },
  { id: "s:sec_gone", kind: "section", sectionId: "sec_gone", ops: 1 },
];
const proposal = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  siteId: "site_1",
  nodeId: PAGE,
  baseRev: 3,
  actor: { kind: "agent", id: "agent_claude01", name: "Claude" },
  landing: "proposal",
  status: "open",
  createdAt: "2026-12-09T09:00:00Z",
  ...extra,
});
const ITEMS = [
  {
    proposal: proposal("pp_branch", { landing: "run_branch", runId: "run_launch01" }),
    components,
    stale: ["s:sec_gone"],
  },
  {
    proposal: proposal("pp_old"),
    components: [components[0]],
    problem: "the page changed",
  },
];
const claude = {
  actor: {
    kind: "agent",
    id: "agent_claude01",
    name: "Claude",
    color: "#2563eb",
    principal: { kind: "human", id: "user_ada000001", name: "Ada" },
    mode: "auto",
    runId: "run_launch01",
  },
  at: { kind: "page", id: PAGE },
  activity: "editing",
  since: "2026-12-09T09:00:00Z",
} as unknown as LivePresence;

function fakeRoom() {
  const listeners = new Set<DocListener>();
  const room = {
    status: "live",
    presence: [claude],
    runs: [{ runId: "run_launch01", label: "Launch post" }],
    claims: [],
    workItems: [],
    siteId: "site_1",
    node: { kind: "page", id: PAGE },
    report: () => {},
    view: () => {},
    release: () => true,
    onEvent: () => () => {},
    onHello: () => () => {},
    onDoc: (listener: DocListener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    send: () => true,
    resync: () => {},
  } as unknown as LiveRoomState;
  const emit = (f: Record<string, unknown>) => {
    for (const l of listeners) l({ schemaVersion: 1, seq: 9, ...f } as LiveFrame);
  };
  return { room, emit };
}

function Harness({
  room,
  dirty,
  onDecided,
}: {
  room: LiveRoomState;
  dirty: boolean;
  onDecided: () => void;
}) {
  const proposals = usePageProposals({ siteId: "site_1", pageId: PAGE, room, stored: STORED });
  const ctx = useMarkContext({ proposals, room, stored: STORED, blockTitle: (type) => type });
  return (
    <>
      <ProposalMarks marks={proposals.marks} ctx={ctx} />
      <PageProposalsCard
        proposals={proposals}
        ctx={ctx}
        dirty={dirty}
        readOnly={false}
        onPreview={() => {}}
        onDecided={onDecided}
      />
      <output data-testid="previewing">{JSON.stringify(proposals.previewing ?? null)}</output>
    </>
  );
}

function mount(routes: Route[], dirty = false) {
  const fetch = serve(
    on("GET", BASE, { status: 200, body: { items: ITEMS } }),
    on("POST", `${BASE}/pp_branch/preview`, (init) => {
      const chosen = JSON.parse(String(init?.body ?? "{}")).components;
      return {
        status: 200,
        body: { components, stale: ["s:sec_gone"], page: PROPOSED, applied: chosen },
      };
    }),
    ...routes,
  );
  const { room, emit } = fakeRoom();
  const onDecided = vi.fn();
  render(
    wrap(
      <TooltipProvider>
        <Harness room={room} dirty={dirty} onDecided={onDecided} />
      </TooltipProvider>,
    ),
  );
  return { fetch, emit, onDecided };
}

const panel = (id: string) => document.querySelector(`[data-page-proposal="${id}"]`) as HTMLElement;

it("marks each part in place with the agent's chip and names what no longer applies", async () => {
  mount([]);
  expect(await screen.findByText("Agent proposals")).toBeInTheDocument();
  expect(screen.getByText("2 open")).toBeInTheDocument();
  await waitFor(() =>
    expect(
      document
        .querySelector('[data-proposal-part="c:sec_srf/t2"]')
        ?.getAttribute("data-proposal-mark"),
    ).toBe("added"),
  );
  const mark = (id: string) =>
    document.querySelector(`[data-proposal-marks] [data-proposal-part="${id}"]`);
  expect(mark("s:sec_hero")?.getAttribute("data-proposal-mark")).toBe("changed");
  expect(mark("c:sec_srf/h1")?.getAttribute("data-proposal-mark")).toBe("removed");
  expect(mark("s:sec_gone")?.getAttribute("data-proposal-mark")).toBe("stale");
  // The chip names the agent, whom it acts for, its mode and the run.
  expect(
    screen.getAllByRole("img", { name: "Claude for Ada · Auto · Run: Launch post" }).length,
  ).toBeGreaterThan(0);
  const branch = panel("pp_branch");
  expect(branch.textContent).toContain("Claude for Ada · Auto");
  expect(branch.textContent).toContain("Whole run");
  // The run's badge links to its review (RFC-0058 E9); a proposal outside a run has none.
  expect(
    within(branch).getByRole("link", { name: "Review run_launch01 block by block" }),
  ).toHaveAttribute("href", "/sites/site_1/runs/run_launch01/review");
  // Parts that apply are choices; the overtaken one is named, not hidden.
  expect(screen.getByRole("checkbox", { name: "Change the Hero section" })).toBeChecked();
  expect(screen.getByRole("checkbox", { name: "Add Text in Generated UI" })).toBeChecked();
  expect(screen.getByRole("checkbox", { name: "Remove Heading in Generated UI" })).toBeChecked();
  expect(branch.textContent).toContain("so they are left out: a new section.");
  // A proposal nothing of which applies can only be rejected.
  const old = panel("pp_old");
  expect(within(old).queryByRole("link", { name: /^Review / })).toBeNull();
  expect(old.textContent).toContain("Out of date");
  const acceptOld = [...old.querySelectorAll("button")].find((b) => b.textContent === "Accept all");
  expect(acceptOld).toBeDisabled();
});

it("accepts the parts left ticked, previews them, and rejects", async () => {
  const { fetch, onDecided } = mount([
    on("POST", `${BASE}/pp_branch/accept`, {
      status: 200,
      body: {
        proposal: {
          ...ITEMS[0]?.proposal,
          status: "partial",
          accepted: ["s:sec_hero", "c:sec_srf/t2"],
          stale: ["s:sec_gone"],
        },
        page: PROPOSED,
        snapshot: { id: "snap_1" },
      },
    }),
    on("POST", `${BASE}/pp_old/reject`, { status: 200, body: { proposal: ITEMS[1]?.proposal } }),
  ]);
  const remove = await screen.findByRole("checkbox", { name: "Remove Heading in Generated UI" });
  fireEvent.click(screen.getByText("Remove Heading in Generated UI"));
  await waitFor(() => expect(remove).not.toBeChecked());
  const branch = panel("pp_branch");
  fireEvent.click(
    [...branch.querySelectorAll("button")].find(
      (b) => b.textContent === "Preview result",
    ) as HTMLElement,
  );
  await waitFor(() =>
    expect(JSON.parse(screen.getByTestId("previewing").textContent ?? "null")).toEqual({
      proposalId: "pp_branch",
      components: ["s:sec_hero", "c:sec_srf/t2"],
    }),
  );
  const accept = await screen.findByRole("button", { name: "Accept 2 of 3" });
  fireEvent.click(accept);
  await waitFor(() => expect(onDecided).toHaveBeenCalled());
  expect(bodyOf(fetch, "POST", `${BASE}/pp_branch/accept`)).toEqual({
    components: ["s:sec_hero", "c:sec_srf/t2"],
  });
  expect(await screen.findByText("Accepted 2 parts")).toBeInTheDocument();
  expect(screen.getByText("1 part no longer applied and was left out.")).toBeInTheDocument();
  fireEvent.click(
    [...panel("pp_old").querySelectorAll("button")].find(
      (b) => b.textContent === "Reject",
    ) as HTMLElement,
  );
  await waitFor(() => expect(bodyOf(fetch, "POST", `${BASE}/pp_old/reject`)).toEqual({}));
});

it("accepts all of it at once, and words the server's refusal", async () => {
  const { fetch } = mount([
    on("POST", `${BASE}/pp_branch/accept`, {
      status: 409,
      body: { error: "stale", message: "none of the chosen components applies to the page now" },
    }),
  ]);
  const branch = await waitFor(() => {
    const p = panel("pp_branch");
    if (!p) throw new Error("not yet");
    return p;
  });
  fireEvent.click(
    [...branch.querySelectorAll("button")].find(
      (b) => b.textContent === "Accept all",
    ) as HTMLElement,
  );
  expect(await screen.findByText("Could not decide on the proposal")).toBeInTheDocument();
  expect(bodyOf(fetch, "POST", `${BASE}/pp_branch/accept`)).toEqual({});
});

it("says someone else decided first, and reloads the list (#626)", async () => {
  const { fetch, onDecided } = mount([
    on("POST", `${BASE}/pp_branch/accept`, {
      status: 409,
      body: { error: "proposal_decided", message: "page proposal pp_branch was decided" },
    }),
  ]);
  const branch = await waitFor(() => {
    const p = panel("pp_branch");
    if (!p) throw new Error("not yet");
    return p;
  });
  const lists = () =>
    fetch.mock.calls.filter(([u, i]) => String(u).startsWith(`${BASE}?`) && !i?.method).length;
  const before = lists();
  fireEvent.click(
    [...branch.querySelectorAll("button")].find(
      (b) => b.textContent === "Accept all",
    ) as HTMLElement,
  );
  expect(
    await screen.findByText(
      "Someone else decided on this proposal just now, so nothing was applied. The list shows where it stands.",
    ),
  ).toBeInTheDocument();
  expect(onDecided).toHaveBeenCalled();
  await waitFor(() => expect(lists()).toBeGreaterThan(before));
});

it("waits for unsaved changes before accepting", async () => {
  mount([], true);
  await screen.findByText("Agent proposals");
  expect(screen.getAllByText("Save or discard your changes first.")).toHaveLength(2);
  for (const b of screen.getAllByRole("button", { name: "Accept all" })) expect(b).toBeDisabled();
});

it("asks again when the room says the page changed", async () => {
  const { fetch, emit } = mount([]);
  await screen.findByText("Agent proposals");
  const lists = () =>
    fetch.mock.calls.filter(([u, i]) => String(u).startsWith(`${BASE}?`) && !i?.method).length;
  const before = lists();
  act(() => emit({ kind: "changed", rev: 5, changed: [], actor: claude.actor, via: "mcp" }));
  await waitFor(() => expect(lists()).toBeGreaterThan(before));
});

it("asks again at once when the room files a proposal, and polls only every minute (#627)", async () => {
  expect(PROPOSALS_POLL_MS).toBe(60_000);
  const { fetch, emit } = mount([]);
  await screen.findByText("Agent proposals");
  const lists = () =>
    fetch.mock.calls.filter(([u, i]) => String(u).startsWith(`${BASE}?`) && !i?.method).length;
  const before = lists();
  act(() =>
    emit({ kind: "notice", code: "proposal_filed", proposalId: "pp_branch", by: claude.actor }),
  );
  await waitFor(() => expect(lists()).toBeGreaterThan(before));
});
