/**
 * Team › a member's passkeys (RFC-0060 §2, §4, #795): the Administrator's "Remove passkeys" and
 * the reset-link dialog's count.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Member } from "../src/lib/api.ts";
import { MembersPage } from "../src/routes/MembersPage.tsx";
import { asRole, NAMES, on, serve, USER_IDS, wrap } from "./roles-fixtures.tsx";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => vi.fn(),
  useSearch: () => ({}),
  useParams: () => ({}),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const member = (role: Member["role"], passkeys?: number): Member => ({
  userId: USER_IDS[role],
  actorId: `user_${role}`,
  name: NAMES[role],
  role,
  joinedAt: "2026-10-01T10:00:00Z",
  email: `${role}@example.com`,
  ...(passkeys === undefined ? {} : { passkeys }),
});

const rowOf = (userId: string) =>
  document.querySelector(`[data-member-id="${userId}"]`) as HTMLElement;
const openMenu = (userId: string) =>
  fireEvent.click(within(rowOf(userId)).getByRole("button", { name: /Actions for/ }));

describe("Team › passkeys (RFC-0060)", { timeout: 45_000 }, () => {
  it("removes a member's passkeys after a confirmation that names the count", async () => {
    const fetch = serve(
      ...asRole("owner"),
      on("GET", "/api/members", {
        status: 200,
        body: { items: [member("owner", 1), member("editor", 2), member("author", 0)] },
      }),
      on("GET", "/api/invites", { status: 200, body: { items: [] } }),
      on("DELETE", `/api/members/${USER_IDS.editor}/passkeys`, {
        status: 200,
        body: { userId: USER_IDS.editor, removed: 2 },
      }),
    );
    render(wrap(<MembersPage />));
    await waitFor(() => expect(rowOf(USER_IDS.author)).toBeTruthy(), { timeout: 15_000 });

    // No passkeys, no item.
    openMenu(USER_IDS.author);
    await screen.findByRole("menuitem", { name: "Create password reset link…" });
    expect(screen.queryByRole("menuitem", { name: "Remove passkeys…" })).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

    openMenu(USER_IDS.editor);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Remove passkeys…" }));
    expect(await screen.findByText("Remove Ece's passkeys?")).toBeInTheDocument();
    expect(screen.getByText(/All 2 of their passkeys stop working at once/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove passkeys" }));
    await waitFor(() =>
      expect(
        fetch.mock.calls.some(
          ([u, i]) =>
            String(u).endsWith(`/api/members/${USER_IDS.editor}/passkeys`) &&
            (i as RequestInit | undefined)?.method === "DELETE",
        ),
      ).toBe(true),
    );
    expect(await screen.findByText("2 passkeys removed")).toBeInTheDocument();
  });

  it("says in the reset-link dialog how many passkeys the account keeps", async () => {
    serve(
      ...asRole("owner"),
      on("GET", "/api/members", {
        status: 200,
        body: { items: [member("owner", 0), member("editor", 3)] },
      }),
      on("GET", "/api/invites", { status: 200, body: { items: [] } }),
    );
    render(wrap(<MembersPage />));
    await waitFor(() => expect(rowOf(USER_IDS.editor)).toBeTruthy(), { timeout: 15_000 });
    openMenu(USER_IDS.editor);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Create password reset link…" }));
    expect(
      await screen.findByText(/This account has 3 passkeys. A reset doesn't remove them/),
    ).toBeInTheDocument();
  });

  it("shows no passkey count or action when the list carries none", async () => {
    serve(
      ...asRole("owner"),
      on("GET", "/api/members", {
        status: 200,
        body: { items: [member("owner"), member("editor")] },
      }),
      on("GET", "/api/invites", { status: 200, body: { items: [] } }),
    );
    render(wrap(<MembersPage />));
    await waitFor(() => expect(rowOf(USER_IDS.editor)).toBeTruthy(), { timeout: 15_000 });
    openMenu(USER_IDS.editor);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Create password reset link…" }));
    await screen.findByText("It works once and expires in one hour.");
    expect(screen.queryByText(/This account has/)).toBeNull();
  });
});
