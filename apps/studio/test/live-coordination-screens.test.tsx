/**
 * RFC-0058 B6 on screen: the editor's live activity panel (runs grouped with counts, Stop and E8's
 * Review run link,
 * claims with Release and Take over, gated by role), the work board (summary, folded, reorder,
 * cancel, take), the room's notices as toasts, and Site settings' agents-per-person field.
 */
import type { LiveClaim, LivePresence, LiveWorkItem } from "@cloudhal/core-contracts";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LiveSettingsSection } from "../src/components/LiveSettings.tsx";
import { RoomActivity } from "../src/components/live/RoomActivity.tsx";
import { RoomPresence } from "../src/components/live/RoomPresence.tsx";
import { WorkBoard } from "../src/components/live/WorkBoard.tsx";
import type { LiveEvent } from "../src/lib/live-coord.ts";
import type { LiveRoomState } from "../src/lib/use-live.ts";
import { ACTOR_IDS, asRole, bodyOf, on, serve, wrap } from "./roles-fixtures.tsx";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const PAGE = "page_home00001";
const ROOM = `/api/sites/site_1/live/page/${PAGE}`;
const at = (pointer: string) => ({
  siteId: "site_1",
  node: { kind: "page" as const, id: PAGE },
  pointer,
});

const agentActor = (id: string, runId: string, principal = "user_dee000001") => ({
  kind: "agent" as const,
  id,
  name: `Agent ${id}`,
  color: "#8a3ffc",
  runId,
  mode: "auto" as const,
  principal: { kind: "human" as const, id: principal, name: "Dee" },
});

const agentHere = (id: string, runId: string, principal?: string) =>
  ({
    actor: agentActor(id, runId, principal),
    at: { siteId: "site_1", node: { kind: "page", id: PAGE } },
    activity: "drafting",
    since: "2026-12-08T10:00:00.000Z",
  }) as LivePresence;

const claimBy = (id: string, actor: LiveClaim["actor"], intent: string): LiveClaim => ({
  id,
  actor,
  scope: [at("/sections/2")],
  intent,
  mode: "soft",
  expiresAt: "2026-12-08T11:00:00.000Z",
  fence: { rev: 1 },
});

const item = (id: string, order: number, state: LiveWorkItem["state"] = "planned") =>
  ({
    id,
    scope: [at(`/sections/${order}`)],
    intent: `Translate section ${order + 1}`,
    state,
    createdBy: agentActor("agk_planner01", "run_root0001"),
    order,
  }) as LiveWorkItem;

function roomOf(over: Partial<LiveRoomState> = {}): LiveRoomState {
  return {
    status: "live",
    presence: [],
    runs: [],
    claims: [],
    workItems: [],
    level: "coordination",
    access: "edit",
    siteId: "site_1",
    node: { kind: "page", id: PAGE },
    report: () => {},
    view: () => {},
    release: vi.fn(() => true),
    onHello: () => () => {},
    onDoc: () => () => {},
    send: () => false,
    resync: () => {},
    onEvent: () => () => {},
    ...over,
  };
}

const openPanel = async () => {
  fireEvent.click(await screen.findByRole("button", { name: /Live activity/ }));
  return screen.findByRole("dialog");
};

describe("the editor's live activity", () => {
  const runs = [{ runId: "run_root0001", label: "Translation run" }];
  const presence = [
    agentHere("agk_one000001", "run_root0001"),
    agentHere("agk_two000001", "run_child001"),
  ];
  const withChild = [...runs, { runId: "run_child001", parentRunId: "run_root0001" }];

  it("groups agents by run with counts, and Stop confirms then stops the run tree", async () => {
    const fetch = serve(
      ...asRole("editor"),
      on("POST", "/api/sites/site_1/live/runs/run_root0001/stop", {
        status: 200,
        body: { runId: "run_root0001", runIds: ["run_root0001", "run_child001"], stopped: 2 },
      }),
    );
    render(wrap(<RoomActivity room={roomOf({ presence, runs: withChild })} />));
    const panel = await openPanel();
    const run = panel.querySelector('[data-live-run="run_root0001"]') as HTMLElement;
    expect(within(run).getByText("2 agents · Translation run")).toBeInTheDocument();
    expect(within(run).getByText("For Dee · Auto")).toBeInTheDocument();
    // E8: the run's review, from its row.
    expect(
      await within(run).findByRole("link", { name: "Review Translation run block by block" }),
    ).toHaveAttribute("href", "/sites/site_1/runs/run_root0001/review");
    fireEvent.click(within(run).getByRole("button", { name: "Stop Translation run" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/Translation run and its child runs stop/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Stop run" }));
    await waitFor(() =>
      expect(
        fetch.mock.calls.some(([u]) => String(u).endsWith("/live/runs/run_root0001/stop")),
      ).toBe(true),
    );
    expect(await screen.findByText("2 runs stopped")).toBeInTheDocument();
  });

  it("shows claims with Release for the holder and Take over for editors", async () => {
    const fetch = serve(
      ...asRole("editor"),
      on("POST", `${ROOM}/claims/clm_agent00001/takeover`, {
        status: 200,
        body: { status: "taken", claim: { id: "clm_mine00002" }, ended: [] },
      }),
    );
    const me = { kind: "human" as const, id: ACTOR_IDS.editor, name: "Ece", color: "#3366ff" };
    const room = roomOf({
      claims: [
        claimBy("clm_mine000001", me, "Fixing the intro"),
        claimBy("clm_agent00001", agentActor("agk_one000001", "run_root0001"), "Rewrite FAQ"),
      ],
    });
    render(wrap(<RoomActivity room={room} />));
    const panel = await openPanel();
    expect(within(panel).getByText("You · Shared · Section 3")).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole("button", { name: "Release Fixing the intro" }));
    expect(room.release).toHaveBeenCalledWith("clm_mine000001");
    fireEvent.click(within(panel).getByRole("button", { name: "Take over Rewrite FAQ" }));
    await waitFor(() =>
      expect(fetch.mock.calls.some(([u]) => String(u).endsWith("/takeover"))).toBe(true),
    );
    expect(await screen.findByText("You hold this part now")).toBeInTheDocument();
  });

  it("offers an Author neither Take over nor Stop on someone else's run", async () => {
    serve(...asRole("author"));
    const room = roomOf({
      presence,
      runs: withChild,
      claims: [claimBy("clm_agent00001", agentActor("agk_one000001", "run_root0001"), "FAQ")],
    });
    render(wrap(<RoomActivity room={room} />));
    const panel = await openPanel();
    expect(within(panel).queryByRole("button", { name: /Take over/ })).toBeNull();
    expect(within(panel).queryByRole("button", { name: /^Stop/ })).toBeNull();
  });

  it("lets an Author stop a run that acts for them", async () => {
    serve(...asRole("author"));
    const mine = [agentHere("agk_mine00001", "run_root0001", ACTOR_IDS.author)];
    render(wrap(<RoomActivity room={roomOf({ presence: mine, runs })} />));
    const panel = await openPanel();
    expect(within(panel).getByRole("button", { name: "Stop Translation run" })).toBeInTheDocument();
  });

  it("coordinates at a level above coordination (RFC-0058 D1: bodies)", async () => {
    serve(...asRole("editor"));
    render(wrap(<RoomActivity room={roomOf({ presence, runs, level: "bodies" })} />));
    const panel = await openPanel();
    expect(within(panel).getByRole("button", { name: "Stop Translation run" })).toBeInTheDocument();
  });

  it("draws nothing below coordination", async () => {
    serve(...asRole("editor"));
    const { container } = render(
      wrap(<RoomActivity room={roomOf({ presence, runs, level: "presence" })} />),
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the room's notices and refusals as toasts", async () => {
    serve(...asRole("editor"));
    let listener: ((event: LiveEvent) => void) | undefined;
    const room = roomOf({
      onEvent: (l) => {
        listener = l;
        return () => {};
      },
    });
    render(wrap(<RoomPresence room={room} />));
    await waitFor(() => expect(listener).toBeDefined());
    listener?.({
      kind: "notice",
      code: "taken_over",
      claimId: "clm_mine000001",
      by: { kind: "human", id: "user_ada000001", name: "Ada", color: "#3366ff" },
    });
    expect(await screen.findByText("Ada took over your claim")).toBeInTheDocument();
    listener?.({ kind: "rejected", code: "something_new", issues: [] });
    expect(await screen.findByText("The live room refused that.")).toBeInTheDocument();
  });
});

describe("the work board", () => {
  const holder = agentActor("agk_one000001", "run_root0001");
  const board = () =>
    roomOf({
      presence: [agentHere("agk_one000001", "run_root0001")],
      claims: [{ ...claimBy("clm_agent00001", holder, "x"), workItem: "wki_active0001" }],
      workItems: [
        item("wki_first00001", 0),
        { ...item("wki_active0001", 1, "active"), claimId: "clm_agent00001" },
        item("wki_done000001", 2, "done"),
        item("wki_gone000001", 3, "abandoned"),
      ],
    });

  it("sums up the plan, folded by default", async () => {
    serve(...asRole("editor"));
    render(wrap(<WorkBoard room={board()} />));
    expect(await screen.findByText("1 of 3 items done · 1 agent")).toBeInTheDocument();
    expect(screen.queryByText("Translate section 1")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show the plan" }));
    expect(await screen.findByText("Translate section 1")).toBeInTheDocument();
    const active = document.querySelector('[data-work-item="wki_active0001"]') as HTMLElement;
    expect(within(active).getByText("In progress")).toBeInTheDocument();
    expect(within(active).getByText("Agent agk_one000001 is on it")).toBeInTheDocument();
    // Done and cancelled items have no controls.
    const done = document.querySelector('[data-work-item="wki_done000001"]') as HTMLElement;
    expect(within(done).queryByRole("button")).toBeNull();
  });

  it("reorders, cancels and takes items through REST", async () => {
    const fetch = serve(...asRole("editor"), (url, init) =>
      init?.method === "POST" && url.startsWith(`${ROOM}/work/`)
        ? url.endsWith("/take")
          ? { status: 200, body: { status: "granted", claim: { id: "clm_mine000009" } } }
          : { status: 200, body: { status: "updated", item: {} } }
        : undefined,
    );
    render(wrap(<WorkBoard room={board()} />));
    fireEvent.click(await screen.findByRole("button", { name: "Show the plan" }));
    fireEvent.click(await screen.findByRole("button", { name: "Move Translate section 1 down" }));
    await waitFor(() =>
      expect(bodyOf(fetch, "POST", `${ROOM}/work/wki_first00001`)).toEqual({ order: 1 }),
    );
    await waitFor(() =>
      expect(bodyOf(fetch, "POST", `${ROOM}/work/wki_active0001`)).toEqual({ order: 0 }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel Translate section 2" }));
    const bodies = (path: string) =>
      fetch.mock.calls
        .filter(([u]) => String(u).endsWith(path))
        .map(([, init]) => JSON.parse(String((init as RequestInit).body)));
    await waitFor(() =>
      expect(bodies("/work/wki_active0001").at(-1)).toEqual({ state: "abandoned" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Take Translate section 1 yourself" }));
    expect(await screen.findByText("You took this item")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Take Translate section 2 yourself" })).toBeNull();
  });

  it("only watches without edit access, and hides below coordination", async () => {
    serve(...asRole("editor"));
    const { unmount } = render(wrap(<WorkBoard room={{ ...board(), access: "view" }} />));
    fireEvent.click(await screen.findByRole("button", { name: "Show the plan" }));
    await screen.findByText("Translate section 1");
    expect(screen.queryByRole("button", { name: /Cancel/ })).toBeNull();
    unmount();
    const { container } = render(wrap(<WorkBoard room={{ ...board(), level: "presence" }} />));
    expect(container).toBeEmptyDOMElement();
  });
});

describe("Site settings › agents per person (RFC-0058 §6a.7)", () => {
  const SETTINGS = "/api/sites/site_1/live/settings";
  const settings = (maxAgents: number, rev: number) => ({
    status: 200,
    body: {
      settings: { siteId: "site_1", live: "coordination", maxAgents, rev },
      levels: ["off", "presence", "coordination"],
    },
  });

  it("the Owner changes it, saved with the level and rev", async () => {
    const fetch = serve(
      ...asRole("owner"),
      on("GET", SETTINGS, settings(50, 2)),
      on("PUT", SETTINGS, { status: 200, body: settings(80, 3).body }),
    );
    render(wrap(<LiveSettingsSection siteId="site_1" />));
    const field = await screen.findByLabelText("Agents per person on a document");
    expect(field).toHaveValue(50);
    fireEvent.change(field, { target: { value: "80" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(bodyOf(fetch, "PUT", SETTINGS)).toEqual({
        live: "coordination",
        rev: 2,
        maxAgents: 80,
      }),
    );
  });

  it("is read-only for an Administrator, who is told why", async () => {
    serve(...asRole("administrator"), on("GET", SETTINGS, settings(50, 2)));
    render(wrap(<LiveSettingsSection siteId="site_1" />));
    const field = await screen.findByLabelText("Agents per person on a document");
    expect(field).toHaveAttribute("readonly");
    expect(
      screen.getByText("Only the Owner changes how many agents a person may run."),
    ).toBeInTheDocument();
  });
});
