/**
 * RFC-0064: the page where the Owner approves a copy for `cloudhal pull`, and the running copy in
 * Site settings. The browser goes back only to this computer, whatever the address says.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RunningExportsSection } from "../src/components/RunningExports.tsx";
import { eventLabelKey } from "../src/lib/activity.ts";
import { parseExportRequest } from "../src/lib/export-approval.ts";
import { ExportApprovalPage } from "../src/routes/ExportApprovalPage.tsx";
import { asRole, bodyOf, on, type Reply, type Route, serve, wrap } from "./roles-fixtures.tsx";

const CHALLENGE = "c".repeat(43);
const STATE = "s".repeat(22);
const GRANTS = "/api/sites/site_abc123/export-grants";
const link = (over: Record<string, string> = {}) =>
  `?${new URLSearchParams({ site: "site_abc123", challenge: CHALLENGE, port: "49152", state: STATE, ...over })}`;
/** A deployment that takes approvals says so in its health answer. */
const HEALTH = { ok: true, exportGrants: 1 };
const SITE = { id: "site_abc123", name: "Acme" };

describe("the approval page's address", () => {
  it("reads a complete request", () => {
    expect(parseExportRequest(link())).toEqual({
      siteId: "site_abc123",
      challenge: CHALLENGE,
      port: 49152,
      state: STATE,
    });
  });

  it("refuses a missing or changed part, and anything but a plain port", () => {
    for (const name of ["site", "challenge", "port", "state"])
      expect(parseExportRequest(link({ [name]: "" })), name).toBeUndefined();
    for (const port of [
      "80",
      "1023",
      "65536",
      "99999",
      "49152@evil.example",
      "49152/x",
      "evil.example:49152",
      "0x1fff",
      "1e4",
      " 49152",
    ])
      expect(parseExportRequest(link({ port })), port).toBeUndefined();
    expect(parseExportRequest(link({ site: "../../x" }))).toBeUndefined();
    expect(parseExportRequest(link({ challenge: "c".repeat(42) }))).toBeUndefined();
    expect(parseExportRequest(link({ state: "a b".repeat(10) }))).toBeUndefined();
  });
});

describe("the approval page", () => {
  let assign: ReturnType<typeof vi.fn<(url: string | URL) => void>>;
  beforeEach(() => {
    assign = vi.fn<(url: string | URL) => void>();
    vi.spyOn(window.location, "assign").mockImplementation(assign);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function open(
    role: "owner" | "administrator",
    search = link(),
    approve?: Reply,
    health: object = HEALTH,
  ) {
    window.history.replaceState(null, "", `/pull/approve${search}`);
    const fetch = serve(
      ...(asRole(role) as Route[]),
      on("GET", "/api/health", { status: 200, body: health }),
      on("GET", "/api/sites/site_abc123", { status: 200, body: SITE }),
      on(
        "POST",
        GRANTS,
        approve ?? { status: 201, body: { id: "exp_1", code: "chxc_1", expiresAt: "" } },
      ),
    );
    render(wrap(<ExportApprovalPage />));
    return fetch;
  }

  it("names the site and what the copy holds, and takes the code to this computer", async () => {
    const fetch = open("owner");
    expect(await screen.findByText(/asks to copy Acme to this computer/)).toBeTruthy();
    expect(screen.getByText("Every page and entry, drafts included")).toBeTruthy();
    expect(screen.getByText(/It leaves out accounts, agent keys, secrets/)).toBeTruthy();
    expect(screen.getByText(/Approve only if you just ran cloudhal pull/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith(`http://127.0.0.1:49152/?code=chxc_1&state=${STATE}`),
    );
    expect(bodyOf(fetch, "POST", GRANTS)).toEqual({ challenge: CHALLENGE });
    expect(await screen.findByText("Approved")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("tells the command when the Owner cancels, and approves nothing", async () => {
    const fetch = open("owner");
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(assign).toHaveBeenCalledWith(
      `http://127.0.0.1:49152/?error=access_denied&state=${STATE}`,
    );
    expect(bodyOf(fetch, "POST", GRANTS)).toBeUndefined();
    expect(screen.getByText("Cancelled")).toBeTruthy();
  });

  it("offers no Approve to anyone but the Owner", async () => {
    open("administrator");
    expect(await screen.findByText("Only the Owner can approve a copy")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
  });

  it("asks nothing of the server for an address it can't use", async () => {
    const fetch = open("owner", link({ port: "80" }));
    expect(await screen.findByText(/Part of it is missing or was changed/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(fetch.mock.calls.some(([u]) => String(u).includes("/api/sites/"))).toBe(false);
  });

  it("says so on a server that takes no approvals", async () => {
    open("owner", link(), undefined, { ok: true });
    expect(await screen.findByText("This server doesn't take approvals")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("stays on the page with the reason when the approval is refused", async () => {
    open("owner", link(), {
      status: 403,
      body: { error: "fresh_sign_in_required", message: "sign in" },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    expect(await screen.findByText("Couldn't approve the copy")).toBeTruthy();
    expect(assign).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
  });
});

describe("a running copy in Site settings", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });
  const RUNNING = {
    id: "exp_1",
    createdAt: "2026-12-30T10:00:00.000Z",
    expiresAt: "2026-12-30T11:00:00.000Z",
    started: true,
  };

  it("shows it to the Owner, and Stop ends it after asking", async () => {
    let grants = [RUNNING];
    const fetch = serve(
      ...(asRole("owner") as Route[]),
      on("GET", "/api/health", { status: 200, body: HEALTH }),
      on("GET", GRANTS, () => ({ status: 200, body: { grants } })),
      on("DELETE", `${GRANTS}/exp_1`, () => {
        grants = [];
        return { status: 204 };
      }),
    );
    render(wrap(<RunningExportsSection siteId="site_abc123" />));
    expect(await screen.findByText("The command is reading the site")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(fetch.mock.calls.some(([, i]) => i?.method === "DELETE")).toBe(false);
    fireEvent.click(within(dialog).getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(screen.queryByText("The command is reading the site")).toBeNull());
    expect(fetch.mock.calls.filter(([, i]) => i?.method === "DELETE")).toHaveLength(1);
    expect(await screen.findByText("The copy was stopped")).toBeTruthy();
  });

  it("asks nothing for anyone else, and shows nothing where the server takes no approvals", async () => {
    const asAdmin = serve(...(asRole("administrator") as Route[]));
    const { container } = render(wrap(<RunningExportsSection siteId="site_abc123" />));
    await waitFor(() => expect(asAdmin).toHaveBeenCalled());
    expect(asAdmin.mock.calls.some(([u]) => String(u).includes("export-grants"))).toBe(false);
    expect(container.textContent).toBe("");
    cleanup();
    const older = serve(
      ...(asRole("owner") as Route[]),
      on("GET", "/api/health", { status: 200, body: { ok: true } }),
    );
    render(wrap(<RunningExportsSection siteId="site_abc123" />));
    await waitFor(() =>
      expect(older.mock.calls.some(([u]) => String(u).endsWith("/api/health"))).toBe(true),
    );
    expect(older.mock.calls.some(([u]) => String(u).includes("export-grants"))).toBe(false);
    expect(screen.queryByText("Copy in progress")).toBeNull();
  });
});

it("labels the copy's audit rows in Activity", () => {
  expect(["export.approve", "export.start", "export.end"].map(eventLabelKey)).toEqual([
    "exportApprove",
    "exportStart",
    "exportEnd",
  ]);
});
