/**
 * RFC-0058 E10 on screen: the Approvals page's "Runs to review" card (`GET …/proposals/runs`): one
 * row per run with its child runs grouped under it, linked to its review; an empty state; nothing
 * below `coordination` or on a server without the route. The sidebar's share of the Approvals
 * count (`useRunsToReviewCount`) follows the same gate.
 */
import { TooltipProvider } from "@cloudhal/ui";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RunsToReview } from "../src/components/run-review/RunsToReview.tsx";
import { useRunsToReviewCount } from "../src/components/run-review/useRunsToReview.ts";
import type { RunsToReview as RunsAnswer } from "../src/lib/api.ts";
import { on, serve, wrap } from "./roles-fixtures.tsx";

const PATH = "/api/sites/site_1/proposals/runs";
const writer = { kind: "agent" as const, id: "agent_writer01", name: "Writer" };

const ANSWER: RunsAnswer = {
  level: "coordination",
  items: [
    {
      runId: "run_launch0001",
      kind: "session",
      label: "Launch post",
      state: "running",
      agent: writer,
      agents: 3,
      runs: 2,
      proposals: 4,
      nodes: 3,
      newestAt: "2026-12-12T09:00:00.000Z",
    },
    {
      runId: "run_older00001",
      agent: writer,
      agents: 1,
      runs: 1,
      proposals: 1,
      nodes: 1,
      newestAt: "2026-12-11T09:00:00.000Z",
    },
  ],
  total: 3,
  truncated: false,
};

function Count() {
  return <output data-testid="count">{useRunsToReviewCount("site_1", true)}</output>;
}

const show = () =>
  render(
    wrap(
      <TooltipProvider>
        <RunsToReview siteId="site_1" />
        <Count />
      </TooltipProvider>,
    ),
  );

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Runs to review (RFC-0058 E10)", () => {
  it("lists each run, its child runs grouped, linked to its review", async () => {
    const fetch = serve(on("GET", PATH, { status: 200, body: ANSWER }));
    show();
    const card = await screen.findByTestId("runs-to-review");
    expect(within(card).getByText("Runs to review")).toBeTruthy();
    const launch = within(card).getByRole("link", { name: "Launch post" });
    expect(launch.getAttribute("href")).toBe("/sites/site_1/runs/run_launch0001/review");
    const row = launch.closest("tr") as HTMLElement;
    expect(within(row).getByText("2 runs, child runs included")).toBeTruthy();
    expect(within(row).getByText("Writer and 2 more")).toBeTruthy();
    expect(within(row).getByText("4 changes in 3 articles or pages")).toBeTruthy();
    expect(within(row).getByText("Running")).toBeTruthy();
    // A run the server's run store does not know: named by its id, its state "Ended".
    const older = within(card).getByRole("link", { name: "run_older00001" });
    expect(within(older.closest("tr") as HTMLElement).getByText("Ended")).toBeTruthy();
    // More runs than listed: the description says how many are shown.
    expect(within(card).getByText(/The newest 2 of 3 runs are listed\./)).toBeTruthy();
    // The sidebar counts every run to review, listed or not.
    expect(screen.getByTestId("count").textContent).toBe("3");
    expect(String(fetch.mock.calls[0]?.[0])).toContain(`${PATH}?limit=50`);
  });

  it("says nothing waits when no run is left to review", async () => {
    serve(on("GET", PATH, { status: 200, body: { ...ANSWER, items: [], total: 0 } }));
    show();
    const card = await screen.findByTestId("runs-to-review");
    expect(within(card).getByText("No runs to review")).toBeTruthy();
    expect(within(card).queryByRole("table")).toBeNull();
    expect(screen.getByTestId("count").textContent).toBe("0");
  });

  it("shows nothing below coordination, and nothing on a server without the route", async () => {
    const below = serve(
      on("GET", PATH, { status: 200, body: { ...ANSWER, level: "presence", total: 3 } }),
    );
    show();
    await waitFor(() => expect(below).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByTestId("count").textContent).toBe("0"));
    expect(screen.queryByTestId("runs-to-review")).toBeNull();
    cleanup();
    vi.unstubAllGlobals();

    const missing = serve();
    show();
    await waitFor(() => expect(missing).toHaveBeenCalled());
    expect(screen.queryByTestId("runs-to-review")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByTestId("count").textContent).toBe("0");
  });
});
