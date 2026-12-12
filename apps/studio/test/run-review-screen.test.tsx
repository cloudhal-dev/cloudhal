/**
 * RFC-0058 E8 on screen: the run review at `/sites/:siteId/runs/:runId/review`. One card per
 * article with its block groups (stale ones not tickable), Accept all / none, and the footer that
 * decides each article once: `accept {ops}` with the ticked groups' operations, or `reject`. A
 * branch that grew stops Apply and comes back ticked; a 409 reads the run again; below
 * `coordination` the review is off.
 */
import { TooltipProvider } from "@cloudhal/ui";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configureLive } from "../src/lib/use-live.ts";
import { RunReviewPage } from "../src/routes/RunReviewPage.tsx";
import {
  bodyOf,
  INSTANCE,
  meFor,
  on,
  type Reply,
  type Route,
  serve,
  wrap,
} from "./roles-fixtures.tsx";
import { entry } from "./taxonomy-fixtures.ts";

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
const blk = (n: number) => `blk_review${String(n).padStart(4, "0")}`;

const proposal = (id: string, nodeId: string, ops: number) => ({
  id,
  siteId: "site_1",
  nodeId,
  baseRev: 3,
  ops: Array.from({ length: ops }, (_, i) => ({ op: "delete", block: blk(i) })),
  actor: { kind: "agent", id: "agk_writer0001", name: "Writer" },
  status: "open",
  landing: "run_branch",
  runId: "run_review0001",
  createdAt: "2026-12-12T09:00:00Z",
});

const edit = (n: number, ops: number[]) => ({
  kind: "block",
  block: blk(n),
  ops,
  now: `Block ${n}.`,
  after: `Block ${n}, better.`,
});

/** Article A: two edits and a stale one; article B: one insert. */
const GROUPS_A = [
  edit(1, [0]),
  edit(2, [1, 2]),
  { ...edit(3, [3]), problem: { reason: "changed", message: "changed since" } },
];
const GROUPS_B = [{ kind: "insert", follows: blk(9), ops: [0], after: "A new closing line." }];

interface World {
  /** Operations of A's branch as the run reads now (it grows by changing this). */
  opsA: number;
  groupsA: unknown[];
  accept: (id: string) => Reply;
}

function routes(level: string, world: World): Route[] {
  return [
    on("GET", "/api/me", { status: 200, body: meFor("editor") }),
    on("GET", "/api/instance", { status: 200, body: INSTANCE }),
    on("GET", `${S}/live`, {
      status: 200,
      body: {
        live: level,
        seq: 1,
        nodes: [],
        runs: [{ runId: "run_review0001", label: "Spring edit" }],
        pollMs: 15_000,
      },
    }),
    on("GET", `${S}/proposals`, () => ({
      status: 200,
      body: {
        items: [
          { proposal: proposal("prop_a", "entry_a", world.opsA) },
          { proposal: proposal("prop_b", "entry_b", 1) },
        ],
        runs: { ids: ["run_review0001"], truncated: false },
      },
    })),
    // E9: this run has no page proposals.
    on("GET", `${S}/page-proposals`, {
      status: 200,
      body: { items: [], runs: { ids: ["run_review0001"], truncated: false } },
    }),
    on("GET", `${S}/proposals/prop_a/blocks`, () => ({
      status: 200,
      body: { groups: world.groupsA, total: world.groupsA.length },
    })),
    on("GET", `${S}/proposals/prop_b/blocks`, {
      status: 200,
      body: { groups: GROUPS_B, total: 1 },
    }),
    on("GET", `${S}/entries/entry_a`, {
      status: 200,
      body: entry({ id: "entry_a", title: "Ferries" }),
    }),
    on("GET", `${S}/entries/entry_b`, {
      status: 200,
      body: entry({ id: "entry_b", title: "Harbours" }),
    }),
    on("POST", `${S}/proposals/prop_a/accept`, () => world.accept("prop_a")),
    on("POST", `${S}/proposals/prop_b/accept`, () => world.accept("prop_b")),
    on("POST", `${S}/proposals/prop_b/reject`, {
      status: 200,
      body: { proposal: { ...proposal("prop_b", "entry_b", 1), status: "rejected" } },
    }),
  ];
}

const accepted = (id: string, status = "accepted"): Reply => ({
  status: 200,
  body: { proposal: { ...proposal(id, "entry_a", 4), status } },
});

function mount(level = "coordination", over: Partial<World> = {}) {
  const world: World = {
    opsA: 4,
    groupsA: GROUPS_A,
    accept: (id) => accepted(id, id === "prop_a" ? "partial" : "accepted"),
    ...over,
  };
  const fetch = serve(...routes(level, world));
  render(wrap(<TooltipProvider>{<RunReviewPage />}</TooltipProvider>));
  return { fetch, world };
}

const card = (id: string) =>
  document.querySelector(`[data-review-branch="${id}"]`) as HTMLElement | null;
const group = (key: string) =>
  document.querySelector(`[data-review-group="${key}"]`) as HTMLElement;
const box = (key: string) => within(group(key)).getByRole("checkbox");
/** Ticks or unticks a group by its label, as a person does. */
const tick = (key: string) =>
  fireEvent.click(within(group(key)).getByText(/^(Edited|New|Deleted|Moved) block$/));
const posts = (fetch: ReturnType<typeof serve>) =>
  fetch.mock.calls
    .filter(([, i]) => (i as RequestInit | undefined)?.method === "POST")
    .map(([u]) => String(u).replace(/^https?:\/\/[^/]+/, ""));

async function opened() {
  await waitFor(() => expect(card("prop_a")?.textContent).toContain("Ferries"));
  await waitFor(() => expect(group(`block:${blk(1)}`)).toBeTruthy());
  await waitFor(() => expect(group(`insert:0`)).toBeTruthy());
}

describe("the run review", () => {
  it("shows each article's groups ticked, the stale one not tickable, and the approval rule", async () => {
    mount();
    expect(await screen.findByRole("heading", { name: "Review: Spring edit" })).toBeInTheDocument();
    await opened();
    expect(box(`block:${blk(1)}`)).toBeChecked();
    expect(box(`block:${blk(2)}`)).toBeChecked();
    expect(box(`block:${blk(3)}`)).not.toBeChecked();
    expect(box(`block:${blk(3)}`)).toHaveAttribute("aria-disabled", "true");
    expect(group(`block:${blk(3)}`).textContent).toContain(
      "Someone changed this block after the agent read it.",
    );
    expect(within(card("prop_a") as HTMLElement).getByText("2 of 2 ticked")).toBeInTheDocument();
    // Open in editor reveals the block (E1), an insert the block it follows.
    expect(
      within(group(`block:${blk(2)}`)).getByRole("link", {
        name: "Open Ferries in the editor at this block",
      }),
    ).toHaveAttribute("href", `/sites/site_1/collections/posts/entry_a?block=${blk(2)}`);
    expect(within(group("insert:0")).getByRole("link")).toHaveAttribute(
      "href",
      `/sites/site_1/collections/posts/entry_b?block=${blk(9)}`,
    );
    expect(screen.getByText(/another person who may publish approves it/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Accept 3 of 3" })).toBeEnabled();
  });

  it("decides each article once: the ticked groups' operations, or reject", async () => {
    const { fetch } = mount();
    await opened();
    tick(`block:${blk(1)}`);
    await waitFor(() => expect(box(`block:${blk(1)}`)).not.toBeChecked());
    // Accept none on article B: its branch is rejected.
    fireEvent.click(
      within(card("prop_b") as HTMLElement).getByRole("button", { name: "Accept none" }),
    );
    const apply = await screen.findByRole("button", { name: "Accept 1 of 3" });
    fireEvent.click(apply);
    await waitFor(() =>
      expect(posts(fetch)).toEqual([
        `${S}/proposals/prop_a/accept`,
        `${S}/proposals/prop_b/reject`,
      ]),
    );
    expect(bodyOf(fetch, "POST", `${S}/proposals/prop_a/accept`)).toEqual({ ops: [1, 2] });
    expect(await screen.findByText("2 articles decided")).toBeInTheDocument();
  });

  it("names every operation it shows when all are ticked, never the stale group's", async () => {
    const { fetch } = mount("bodies", { accept: (id) => accepted(id) });
    await opened();
    fireEvent.click(await screen.findByRole("button", { name: "Accept 3 of 3" }));
    await waitFor(() => expect(posts(fetch)).toHaveLength(2));
    expect(bodyOf(fetch, "POST", `${S}/proposals/prop_a/accept`)).toEqual({ ops: [0, 1, 2] });
    expect(bodyOf(fetch, "POST", `${S}/proposals/prop_b/accept`)).toEqual({ ops: [0] });
  });

  it("stops Apply when the branch grew, and shows the new group ticked", async () => {
    const { fetch, world } = mount();
    await opened();
    tick(`block:${blk(1)}`);
    await waitFor(() => expect(box(`block:${blk(1)}`)).not.toBeChecked());
    world.opsA = 5;
    world.groupsA = [...GROUPS_A, edit(4, [4])];
    fireEvent.click(await screen.findByRole("button", { name: "Accept 2 of 3" }));
    expect(
      await screen.findByText(/The run added changes while you were reviewing/),
    ).toBeInTheDocument();
    expect(posts(fetch)).toEqual([]);
    await waitFor(() => expect(group(`block:${blk(4)}`)).toBeTruthy());
    expect(box(`block:${blk(4)}`)).toBeChecked();
    // The person's choice survives the new read.
    expect(box(`block:${blk(1)}`)).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Accept 3 of 4" })).toBeInTheDocument();
  });

  it("reads the run again after a 409, and reports the article as not decided", async () => {
    const { fetch } = mount("coordination", {
      accept: (id) =>
        id === "prop_a"
          ? { status: 409, body: { error: "stale", message: "The text changed." } }
          : accepted(id),
    });
    await opened();
    const reads = () =>
      fetch.mock.calls.filter(
        ([u, i]) =>
          String(u).includes("/proposals?") && (i as RequestInit | undefined)?.method !== "POST",
      ).length;
    const before = reads();
    fireEvent.click(await screen.findByRole("button", { name: "Accept 3 of 3" }));
    expect(await screen.findByText("1 article was not decided")).toBeInTheDocument();
    expect(await screen.findByText("1 article decided")).toBeInTheDocument();
    // Once for Apply's own check, once more after the 409.
    await waitFor(() => expect(reads()).toBeGreaterThanOrEqual(before + 2));
  });

  it("is off below coordination, and reads nothing of the run", async () => {
    const { fetch } = mount("presence");
    expect(await screen.findByText("Run review is off")).toBeInTheDocument();
    expect(fetch.mock.calls.some(([u]) => String(u).includes("/proposals"))).toBe(false);
  });
});
