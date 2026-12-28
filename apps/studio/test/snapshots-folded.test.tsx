/**
 * Folded snapshots in Studio (RFC-0059 §4.4, #889): the marks in the list, Compare, a rollback that
 * goes to the snapshot the content went into, preview links and an agent's rollback request.
 */
import type { Site, Snapshot } from "@cloudhal/core-contracts";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApproveRequestDialog } from "../src/components/ApproveRequestDialog.tsx";
import { PreviewSnapshotSelect } from "../src/components/PreviewLinkParts.tsx";
import { en } from "../src/i18n/en.ts";
import { ApiRequestError } from "../src/lib/api/http.ts";
import type { Approval } from "../src/lib/api.ts";
import { apiErrorText } from "../src/lib/api-errors.ts";
import { keptBases } from "../src/lib/diff.ts";
import { foldedInto, olderThanLive } from "../src/lib/snapshots.ts";
import { SnapshotsPage } from "../src/routes/SnapshotsPage.tsx";
import { asRole, type Reply, type Route, serve, wrap } from "./roles-fixtures.tsx";

const url = vi.hoisted(() => ({ search: {} as { diff?: string } }));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useParams: () => ({ siteId: "site_1" }),
  useNavigate: () => vi.fn(),
  useSearch: () => url.search,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  url.search = {};
});

const BASE = "/api/sites/site_1";
const SITE = {
  schemaVersion: 1,
  id: "site_1",
  rev: 1,
  name: "Demo",
  slug: "demo",
  defaultLocale: "en",
  locales: ["en"],
  pageIds: [],
  publishedSnapshotId: "snap_live",
  createdAt: "2026-10-08T08:00:00Z",
  updatedAt: "2026-10-08T08:00:00Z",
} as unknown as Site;

const snap = (id: string, label: string, parentId?: string, squashedInto?: string) =>
  ({
    schemaVersion: 2,
    id,
    siteId: "site_1",
    ...(parentId ? { parentId } : {}),
    siteRev: 1,
    reason: "agentMutation",
    label,
    actor: { kind: "agent", id: "agent_1", name: "Claude" },
    refs: { format: "tree/1", root: "0", count: 0 },
    summary: { added: 0, changed: 1, removed: 0 },
    createdAt: "2026-10-08T09:00:00Z",
    ...(squashedInto ? { squashedInto } : {}),
  }) as unknown as Snapshot;

/** Newest first: live, then a session of three folded into `snap_last`, then a kept one. */
const LIST = [
  snap("snap_live", "Launch", "snap_last"),
  snap("snap_last", "Session end", "snap_b"),
  snap("snap_b", "Edit two", "snap_a", "snap_last"),
  snap("snap_a", "Edit one", "snap_kept", "snap_last"),
  snap("snap_kept", "Before the session"),
];
const squashed = (into: string): Reply => ({
  status: 409,
  body: { error: "snapshot_squashed", message: "folded", details: { squashedInto: into } },
});

function server(
  list: Snapshot[] | (() => Snapshot[]),
  extra: Route = () => undefined,
  site: Site = SITE,
) {
  const now = () => (typeof list === "function" ? list() : list);
  return serve(...(asRole("owner") as Route[]), extra, (path, init) => {
    if ((init?.method ?? "GET") !== "GET") return undefined;
    if (path === BASE) return { status: 200, body: site };
    if (path.split("?")[0] === `${BASE}/snapshots`) return { status: 200, body: now() };
    const one = now().find((s) => path === `${BASE}/snapshots/${s.id}`);
    if (one) return { status: 200, body: one };
    if (path.includes("/diff/"))
      return { status: 200, body: { added: [], changed: [], removed: [] } };
    return undefined;
  });
}

const rollbacks = (fetch: ReturnType<typeof serve>) =>
  fetch.mock.calls
    .filter(([u]) => String(u).endsWith("/rollback"))
    .map(([u, init]) => ({
      url: String(u),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    }));
const diffs = (fetch: ReturnType<typeof serve>) =>
  fetch.mock.calls.map(([u]) => String(u).split("?")[0]).filter((u) => u?.includes("/diff/"));

async function row(label: string) {
  const table = await screen.findByTestId("snapshot-timeline");
  return within(within(table).getByText(label).closest("tr") as HTMLElement);
}

describe("folded snapshots in the list", () => {
  it("marks them, links where they went, and offers only a rollback", async () => {
    server(LIST);
    render(wrap(<SnapshotsPage />));
    const folded = await row("Edit two");
    expect(folded.getByText("Folded")).toBeInTheDocument();
    expect(
      folded.getByRole("link", { name: /^Folded into Session end · Oct 8, 2026/ }),
    ).toHaveAttribute("href", "/sites/site_1/snapshots?diff=snap_last");
    const compare = folded.getByRole("button", { name: "Compare" });
    expect(compare).toBeDisabled();
    fireEvent.focus(compare.parentElement as HTMLElement);
    expect(
      await screen.findByText("This snapshot was folded, so its content is gone"),
    ).toBeInTheDocument();
    expect(folded.getByRole("button", { name: "Roll back" })).toBeEnabled();
    const kept = await row("Before the session");
    expect(kept.queryByText("Folded")).toBeNull();
    expect(kept.getByRole("button", { name: "Compare" })).toBeEnabled();
  });

  it("disables Publish on a folded one newer than the live version", async () => {
    server(LIST, undefined, { ...SITE, publishedSnapshotId: "snap_kept" } as Site);
    render(wrap(<SnapshotsPage />));
    const folded = await row("Edit two");
    await waitFor(() => expect(folded.getByRole("button", { name: "Publish" })).toBeDisabled());
    expect((await row("Session end")).getByRole("button", { name: "Publish" })).toBeEnabled();
  });

  it("offers no rollback when it went into the live version", async () => {
    server(LIST, undefined, { ...SITE, publishedSnapshotId: "snap_last" } as Site);
    render(wrap(<SnapshotsPage />));
    const folded = await row("Edit two");
    await waitFor(() => expect(folded.queryByRole("button", { name: "Publish" })).toBeNull());
    expect(folded.queryByRole("button", { name: "Roll back" })).toBeNull();
  });

  it("knows what is older than the live version when that row is not shown", async () => {
    server(LIST);
    render(wrap(<SnapshotsPage />));
    await screen.findByTestId("snapshot-timeline");
    fireEvent.change(screen.getByPlaceholderText("Search snapshots"), {
      target: { value: "Edit one" },
    });
    const only = await row("Edit one");
    expect(screen.queryByText("Launch")).toBeNull();
    expect(only.getByRole("button", { name: "Roll back" })).toBeEnabled();
    expect(only.queryByRole("button", { name: "Publish" })).toBeNull();
  });
});

describe("rolling back to a folded snapshot", () => {
  const ok: Route = (path, init) =>
    path.endsWith("/rollback") && init?.method === "POST"
      ? { status: 200, body: { site: SITE, snapshot: snap("snap_new", "Rollback") } }
      : undefined;

  it("names the snapshot it goes to and confirms that one", async () => {
    const fetch = server(LIST, ok);
    render(wrap(<SnapshotsPage />));
    fireEvent.click((await row("Edit one")).getByRole("button", { name: "Roll back" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    expect(dialog.getByText("Roll back to another snapshot?")).toBeInTheDocument();
    expect(dialog.getByText(/“Edit one” was folded/)).toBeInTheDocument();
    const target = within(dialog.getByTestId("rollback-target"));
    expect(target.getByText("Session end")).toBeInTheDocument();
    expect(target.getByText(/Oct 8, 2026/)).toBeInTheDocument();
    expect(rollbacks(fetch)).toEqual([]);
    fireEvent.click(dialog.getByRole("button", { name: "Roll back" }));
    await waitFor(() =>
      expect(rollbacks(fetch)).toEqual([
        { url: `${BASE}/snapshots/snap_a/rollback`, body: { confirmSquashedInto: "snap_last" } },
      ]),
    );
    expect(await screen.findByText("Rolled back")).toBeInTheDocument();
  });

  it("sends no confirmation for a snapshot that still has its content", async () => {
    const fetch = server(LIST, ok);
    render(wrap(<SnapshotsPage />));
    fireEvent.click((await row("Before the session")).getByRole("button", { name: "Roll back" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    expect(dialog.queryByTestId("rollback-target")).toBeNull();
    fireEvent.click(dialog.getByRole("button", { name: "Roll back" }));
    await waitFor(() =>
      expect(rollbacks(fetch)).toEqual([
        { url: `${BASE}/snapshots/snap_kept/rollback`, body: undefined },
      ]),
    );
  });

  it("asks again when the snapshot was folded after the list loaded", async () => {
    let list = LIST.map((s) => {
      const { squashedInto: _gone, ...rest } = s as Snapshot & { squashedInto?: string };
      return rest as Snapshot;
    });
    const fetch = server(
      () => list,
      (path, init) => {
        if (!path.endsWith("/rollback")) return undefined;
        list = LIST;
        return init?.body ? ok(path, init) : squashed("snap_last");
      },
    );
    render(wrap(<SnapshotsPage />));
    fireEvent.click((await row("Edit one")).getByRole("button", { name: "Roll back" }));
    const first = within(await screen.findByRole("alertdialog"));
    fireEvent.click(first.getByRole("button", { name: "Roll back" }));
    expect(await screen.findByText("Nothing was rolled back yet")).toBeInTheDocument();
    const dialog = within(screen.getByRole("alertdialog"));
    expect(within(dialog.getByTestId("rollback-target")).getByText("Session end")).toBeVisible();
    expect(rollbacks(fetch)).toHaveLength(1);
    await waitFor(() =>
      expect(dialog.getByRole("button", { name: "Roll back" })).not.toHaveAttribute("aria-busy"),
    );
    fireEvent.click(dialog.getByRole("button", { name: "Roll back" }));
    await waitFor(() => expect(rollbacks(fetch)).toHaveLength(2));
    expect(rollbacks(fetch)[1]?.body).toEqual({ confirmSquashedInto: "snap_last" });
  });

  it("says there is nothing to roll back when it was folded into the live version meanwhile", async () => {
    let site = SITE;
    serve(...(asRole("owner") as Route[]), (path, init) => {
      if (path.endsWith("/rollback") && init?.method === "POST") {
        site = { ...SITE, publishedSnapshotId: "snap_last" } as Site;
        return {
          status: 400,
          body: { error: "bad_request", message: "it is not an ancestor to roll back to" },
        };
      }
      if (path === BASE) return { status: 200, body: site };
      if (path === `${BASE}/snapshots`) return { status: 200, body: LIST };
      if (path === `${BASE}/snapshots/snap_a`) return { status: 200, body: LIST[3] };
      return undefined;
    });
    render(wrap(<SnapshotsPage />));
    fireEvent.click((await row("Edit one")).getByRole("button", { name: "Roll back" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    fireEvent.click(dialog.getByRole("button", { name: "Roll back" }));
    expect(await screen.findByText("Nothing to roll back")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });
});

describe("comparing around folded snapshots", () => {
  it("says a folded one has nothing to compare and leads to where it went", async () => {
    url.search = { diff: "snap_b" };
    const fetch = server(LIST);
    render(wrap(<SnapshotsPage />));
    const dialog = within(await screen.findByTestId("snapshot-diff"));
    expect(await dialog.findByText("This snapshot was folded")).toBeInTheDocument();
    expect(dialog.getByText(/It went into “Session end”/)).toBeInTheDocument();
    expect(dialog.getByRole("link", { name: "Show that snapshot's changes" })).toHaveAttribute(
      "href",
      "/sites/site_1/snapshots?diff=snap_last",
    );
    expect(diffs(fetch)).toEqual([]);
  });

  it("passes over folded ancestors for the nearest one with content", async () => {
    url.search = { diff: "snap_last" };
    const fetch = server(LIST);
    render(wrap(<SnapshotsPage />));
    expect(await screen.findByText(/compares with “Before the session”/)).toBeInTheDocument();
    await waitFor(() =>
      expect(diffs(fetch)).toEqual([`${BASE}/snapshots/snap_kept/diff/snap_last`]),
    );
  });

  it("asks for a longer list when folded ancestors leave the usual one", async () => {
    url.search = { diff: "snap_last" };
    const near = LIST.slice(0, 3);
    const fetch = server(near, (path) =>
      path === `${BASE}/snapshots?limit=500` ? { status: 200, body: LIST } : undefined,
    );
    render(wrap(<SnapshotsPage />));
    await waitFor(() =>
      expect(diffs(fetch)).toEqual([`${BASE}/snapshots/snap_kept/diff/snap_last`]),
    );
  });

  it("reads the headers again when the server says one was folded meanwhile", async () => {
    url.search = { diff: "snap_last" };
    let list = [
      snap("snap_live", "Launch"),
      snap("snap_last", "Session end", "snap_kept"),
      LIST[4],
    ];
    const fetch = server(
      () => list as Snapshot[],
      (path) => {
        if (!path.includes("/diff/")) return undefined;
        list = [LIST[0], snap("snap_last", "Session end", "snap_kept", "snap_live"), LIST[4]];
        return squashed("snap_live");
      },
    );
    render(wrap(<SnapshotsPage />));
    const dialog = within(await screen.findByTestId("snapshot-diff"));
    expect(await dialog.findByText("This snapshot was folded")).toBeInTheDocument();
    expect(diffs(fetch)).toHaveLength(1);
  });

  it("finds the nearest whole ancestor, or none", () => {
    const known = new Map(LIST.map((s) => [s.id, s]));
    const last = LIST[1] as Snapshot;
    expect(keptBases(last, "snap_live", known)).toEqual({
      bases: { previous: "snap_kept", live: "snap_live" },
      jumped: true,
      unknown: false,
    });
    known.delete("snap_kept");
    expect(keptBases(last, "snap_live", known)).toEqual({
      bases: { live: "snap_live" },
      jumped: true,
      unknown: true,
    });
    // Nothing known about the parent: the server decides.
    expect(keptBases(last, undefined, new Map()).bases).toEqual({ previous: "snap_b" });
    const first = { id: "a", squashedInto: "z" };
    expect(keptBases({ id: "z", parentId: "a" }, undefined, new Map([["a", first]]))).toEqual({
      bases: {},
      jumped: true,
      unknown: false,
    });
  });
});

describe("elsewhere", () => {
  it("leaves folded snapshots out of preview links and says so", async () => {
    server(LIST);
    render(
      wrap(
        <PreviewSnapshotSelect
          site={SITE}
          value={undefined}
          onChange={() => undefined}
          error={undefined}
        />,
      ),
    );
    expect(await screen.findByText(/Folded snapshots aren't listed/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("combobox"));
    const options = (await screen.findAllByRole("option")).map((o) => o.textContent);
    expect(options).toHaveLength(3);
    expect(options.join()).not.toMatch(/Edit (one|two)/);
  });

  it("shows where an agent's confirmed rollback goes", async () => {
    server(LIST);
    const request = {
      id: "appr_1",
      tool: "rollback",
      prompt: "Snapshot was folded into a later one.",
      actor: { kind: "agent", id: "agent_1", name: "Claude" },
      input: { siteId: "site_1", snapshotId: "snap_a", confirmSquashedInto: "snap_last" },
      expiresAt: "2026-10-09T09:00:00Z",
    } as unknown as Approval;
    render(
      wrap(
        <ApproveRequestDialog
          siteId="site_1"
          request={request}
          onOpenChange={() => undefined}
          onConfirm={() => undefined}
          busy={false}
        />,
      ),
    );
    const dialog = within(await screen.findByTestId("approve-dialog"));
    expect(dialog.getByText("Asked for (folded)")).toBeInTheDocument();
    expect(dialog.getByText("snap_a")).toBeInTheDocument();
    expect(dialog.getByText("snap_last")).toBeInTheDocument();
    expect(dialog.getByRole("link")).toHaveAttribute(
      "href",
      "/sites/site_1/snapshots?diff=snap_last",
    );
  });

  it("words the refusal and reads where the snapshot went", () => {
    const error = new ApiRequestError(409, {
      error: "snapshot_squashed",
      message: "snapshot snap_a was folded into snapshot snap_last",
      details: { squashedInto: "snap_last" },
    });
    const t = ((key: string) => key) as Parameters<typeof apiErrorText>[0];
    expect(en.errors.api.snapshot_squashed).toMatch(/folded/);
    expect(apiErrorText(t, error)).toBe("errors.api.snapshot_squashed");
    expect(foldedInto(error)).toBe("snap_last");
    expect(foldedInto(new ApiRequestError(409, { error: "conflict", message: "" }))).toBe(
      undefined,
    );
  });

  it("orders around the live snapshot over the whole list", () => {
    const older = olderThanLive(LIST, "snap_last");
    expect(LIST.map(older)).toEqual([false, false, true, true, true]);
    expect(LIST.map(olderThanLive(LIST, "snap_gone"))).not.toContain(true);
    expect(olderThanLive(undefined, undefined)({ id: "x" })).toBe(false);
  });
});
