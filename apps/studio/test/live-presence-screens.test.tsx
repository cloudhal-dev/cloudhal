/**
 * RFC-0058 A7 on screen: the dashboard's Now card from the lobby's roll-up (the person looking
 * left out, agents grouped by run), nothing at all while live is off, and Site settings › Live
 * presence (save with `rev`, the no-access and unavailable views).
 */
import type { LivePresence } from "@cloudhal/core-contracts";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveSettingsSection } from "../src/components/LiveSettings.tsx";
import { NowCard } from "../src/components/site-overview/NowCard.tsx";
import { configureLive } from "../src/lib/use-live.ts";
import { ACTOR_IDS, asRole, bodyOf, on, serve, wrap } from "./roles-fixtures.tsx";

const LOBBY = "/api/sites/site_1/live";
const SETTINGS = "/api/sites/site_1/live/settings";

beforeEach(() => {
  // The lobby polls its roll-up: no sockets in happy-dom's place.
  configureLive({ WebSocket: undefined, EventSource: undefined });
});

afterEach(() => {
  configureLive(null);
  cleanup();
  vi.unstubAllGlobals();
});

const entry = (
  id: string,
  actor: Partial<LivePresence["actor"]>,
  activity: LivePresence["activity"] = "editing",
) =>
  ({
    actor: { kind: "human", id, name: id, color: "#3366ff", ...actor },
    at: { siteId: "site_1", node: { kind: "page", id: "page_home00001" } },
    activity,
    since: "2026-12-07T10:00:00.000Z",
  }) as LivePresence;

describe("the dashboard's Now card", () => {
  it("shows who is where and the open runs, without the person looking", async () => {
    serve(
      ...asRole("editor"),
      on("GET", LOBBY, {
        status: 200,
        body: {
          live: "presence",
          seq: 2,
          nodes: [
            {
              node: { kind: "page", id: "page_home00001" },
              presence: [
                entry(ACTOR_IDS.editor, { name: "Ece" }),
                entry("user_ada000001", { name: "Ada Lovelace" }),
                entry(
                  "agk_writer0001",
                  { kind: "agent", name: "Writer", runId: "run_1", mode: "edits" },
                  "drafting",
                ),
              ],
            },
          ],
          runs: [{ runId: "run_1", label: "Fix the links" }],
          pollMs: 15_000,
        },
      }),
    );
    render(wrap(<NowCard siteId="site_1" />));
    const card = await screen.findByTestId("now-card");
    const ada = card.querySelector('[data-now-actor="user_ada000001"]') as HTMLElement;
    expect(within(ada).getAllByText("Ada Lovelace").length).toBeGreaterThan(0);
    expect(within(ada).getAllByText("Editing").length).toBeGreaterThan(0);
    expect(card.querySelector(`[data-now-actor="${ACTOR_IDS.editor}"]`)).toBeNull();
    const run = card.querySelector('[data-now-run="run_1"]') as HTMLElement;
    expect(within(run).getByText("Fix the links")).toBeInTheDocument();
    expect(within(run).getByText("1 agent")).toBeInTheDocument();
    // An agent chip names its mode; a person's never carries an email.
    const chip = within(run).getByRole("img");
    expect(chip.getAttribute("aria-label")).toContain("Writer");
    expect(card.textContent).not.toContain("@");
  });

  it("draws nothing while live is off on the site", async () => {
    const fetch = serve(
      ...asRole("editor"),
      on("GET", LOBBY, { status: 409, body: { error: "live_off", message: "off" } }),
    );
    const { container } = render(wrap(<NowCard siteId="site_1" />));
    await waitFor(() =>
      expect(fetch.mock.calls.some(([url]) => String(url).endsWith(LOBBY))).toBe(true),
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(container).toBeEmptyDOMElement();
  });

  it("draws nothing when live is turned off in Studio", () => {
    configureLive(null);
    const fetch = serve(...asRole("editor"));
    const { container } = render(wrap(<NowCard siteId="site_1" />));
    expect(container).toBeEmptyDOMElement();
    expect(fetch.mock.calls.some(([url]) => String(url).includes("/live"))).toBe(false);
  });
});

describe("Site settings › Live presence", () => {
  const settings = (live: string, rev: number, levels = ["off", "presence", "coordination"]) => ({
    status: 200,
    body: { settings: { siteId: "site_1", live, rev }, levels },
  });

  it("saves the level with its rev", async () => {
    const fetch = serve(
      ...asRole("administrator"),
      on("GET", SETTINGS, settings("off", 3)),
      on("PUT", SETTINGS, { status: 200, body: settings("presence", 4).body }),
    );
    render(wrap(<LiveSettingsSection siteId="site_1" />));
    fireEvent.click(await screen.findByRole("radio", { name: /Show who's here/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(bodyOf(fetch, "PUT", SETTINGS)).toEqual({ live: "presence", rev: 3 }),
    );
    expect(await screen.findByText("On")).toBeInTheDocument();
  });

  it("offers coordination where the server knows it (RFC-0058 B3)", async () => {
    const fetch = serve(
      ...asRole("administrator"),
      on("GET", SETTINGS, settings("presence", 4)),
      on("PUT", SETTINGS, { status: 200, body: settings("coordination", 5).body }),
    );
    render(wrap(<LiveSettingsSection siteId="site_1" />));
    fireEvent.click(await screen.findByRole("radio", { name: /Presence and coordination/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(bodyOf(fetch, "PUT", SETTINGS)).toEqual({ live: "coordination", rev: 4 }),
    );
    expect(await screen.findByText("Coordinating")).toBeInTheDocument();
  });

  it("offers only the levels an older server knows", async () => {
    serve(...asRole("administrator"), on("GET", SETTINGS, settings("off", 1, ["off", "presence"])));
    render(wrap(<LiveSettingsSection siteId="site_1" />));
    expect(await screen.findByRole("radio", { name: /Show who's here/ })).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: /Presence and coordination/ })).toBeNull();
  });

  it("offers live bodies where the server lists them (RFC-0058 D7)", async () => {
    const all = ["off", "presence", "coordination", "bodies"];
    const fetch = serve(
      ...asRole("administrator"),
      on("GET", SETTINGS, settings("coordination", 6, all)),
      on("PUT", SETTINGS, { status: 200, body: settings("bodies", 7, all).body }),
    );
    render(wrap(<LiveSettingsSection siteId="site_1" />));
    const bodies = await screen.findByRole("radio", { name: /Edit articles together live/ });
    expect(screen.getAllByRole("radio")).toHaveLength(4);
    fireEvent.click(bodies);
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(bodyOf(fetch, "PUT", SETTINGS)).toEqual({ live: "bodies", rev: 6 }));
    expect(await screen.findByText("Live editing")).toBeInTheDocument();
  });

  it("keeps a site at bodies on a server that does not offer them", async () => {
    const fetch = serve(
      ...asRole("administrator"),
      on("GET", SETTINGS, settings("bodies", 6)),
      on("PUT", SETTINGS, { status: 200, body: settings("coordination", 7).body }),
    );
    render(wrap(<LiveSettingsSection siteId="site_1" />));
    const radios = await screen.findAllByRole("radio");
    expect(radios).toHaveLength(3);
    for (const radio of radios) expect(radio).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: /Presence and coordination/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(bodyOf(fetch, "PUT", SETTINGS)).toEqual({ live: "coordination", rev: 6 }),
    );
  });

  it("is read-only below Administrator", async () => {
    serve(...asRole("editor"));
    render(wrap(<LiveSettingsSection siteId="site_1" />));
    expect(await screen.findByText("Only administrators change live presence")).toBeInTheDocument();
  });

  it("says so on a server without the setting", async () => {
    serve(...asRole("owner"), on("GET", SETTINGS, { status: 404, body: { error: "not_found" } }));
    render(wrap(<LiveSettingsSection siteId="site_1" />));
    expect(
      await screen.findByText("Live presence isn't available on this server"),
    ).toBeInTheDocument();
  });
});
