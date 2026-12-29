/**
 * Team and accounts without a password (RFC-0060 phase 5, #948): the marks and the warning, only
 * for people who manage members; removing a member's passkeys with the reset link shown once; the
 * Owner's only Administrator; and a transfer by an Owner without a password.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InstanceInfo, Member } from "../src/lib/api.ts";
import { MembersPage } from "../src/routes/MembersPage.tsx";
import {
  bodyOf,
  INSTANCE,
  meFor,
  NAMES,
  on,
  type Reply,
  type Route,
  serve,
  USER_IDS,
  wrap,
} from "./roles-fixtures.tsx";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => vi.fn(),
  useSearch: () => ({}),
  useParams: () => ({}),
}));
const stepUp = vi.hoisted(() => ({ confirm: vi.fn() }));
vi.mock("../src/lib/step-up.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/step-up.ts")>()),
  confirmWithPasskey: () => stepUp.confirm(),
}));
vi.mock("../src/lib/auth.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/lib/auth.ts")>();
  const at = "2026-10-08T09:00:00Z";
  const current = async () => ({
    user: { id: "u_owner", name: "Halil", email: "owner@example.com", createdAt: at },
    session: { id: "s1", token: "t1", createdAt: at, updatedAt: at, expiresAt: at },
  });
  return { ...real, account: { ...real.account, current } };
});

beforeEach(() => {
  vi.stubGlobal("PublicKeyCredential", function PublicKeyCredential() {});
  stepUp.confirm.mockReset().mockResolvedValue("confirmed");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const member = (role: Member["role"], over: Partial<Member> = {}): Member => ({
  userId: USER_IDS[role],
  actorId: `user_${role}`,
  name: NAMES[role],
  role,
  joinedAt: "2026-10-01T10:00:00Z",
  email: `${role}@example.com`,
  passkeys: 0,
  ...over,
});
type Counts = InstanceInfo["passwordless"];

/** The Team page of someone in `role`, with these members, counts and further routes. */
async function team(
  members: Member[],
  o: { role?: Member["role"]; counts?: Counts; routes?: Route[]; password?: boolean } = {},
) {
  const fetch = serve(
    ...(o.routes ?? []),
    on("GET", "/api/me", { status: 200, body: meFor(o.role ?? "owner") }),
    on("GET", "/api/instance", {
      status: 200,
      body: { ...INSTANCE, ...(o.counts ? { passwordless: o.counts } : {}) },
    }),
    on("GET", "/api/members", { status: 200, body: { items: members } }),
    on("GET", "/api/invites", { status: 200, body: { items: [] } }),
    on("GET", "/api/account/passkeys", {
      status: 200,
      body: { items: [], addedSinceLastSignIn: [], password: o.password ?? true },
    }),
  );
  render(wrap(<MembersPage />));
  const last = members.at(-1) as Member;
  await waitFor(() => expect(rowOf(last.userId)).toBeTruthy(), { timeout: 15_000 });
  return fetch;
}
const rowOf = (userId: string) =>
  document.querySelector(`[data-member-id="${userId}"]`) as HTMLElement;
async function choose(userId: string, item: string) {
  fireEvent.click(within(rowOf(userId)).getByRole("button", { name: /Actions for/ }));
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
}
const sent = (fetch: ReturnType<typeof serve>, method: string, path: string) =>
  fetch.mock.calls.filter(
    ([u, i]) => String(u).endsWith(path) && (i as RequestInit | undefined)?.method === method,
  ).length;

describe("marks and the warning", { timeout: 45_000 }, () => {
  it("marks accounts without a password, and those that can't sign in", async () => {
    await team(
      [
        member("owner"),
        member("editor", { passwordless: true, passkeys: 2 }),
        member("author", { passwordless: true, lockedOut: true }),
      ],
      { counts: { accounts: 2, lockedOut: 1, ownerAtRisk: false } },
    );
    expect(rowOf(USER_IDS.owner)).not.toHaveTextContent("Passkey only");
    expect(rowOf(USER_IDS.editor)).toHaveTextContent("Passkey only");
    expect(rowOf(USER_IDS.author)).toHaveTextContent("Can't sign in");
    const warning = await screen.findByTestId("members-locked-out");
    expect(warning).toHaveTextContent("1 person can't sign in");
    expect(warning).toHaveTextContent("Create a password reset link for each of them");
    expect(warning).not.toHaveTextContent("ownership has to be transferred");
    expect(screen.queryByTestId("members-owner-at-risk")).toBeNull();
  });

  it("says what to do about an Owner who can't sign in, since nobody can make their link", async () => {
    await team(
      [member("owner", { passwordless: true, lockedOut: true }), member("administrator")],
      { role: "administrator", counts: { accounts: 1, lockedOut: 1, ownerAtRisk: false } },
    );
    const warning = await screen.findByTestId("members-locked-out");
    expect(warning).toHaveTextContent("“Forgot password?”");
    expect(warning).toHaveTextContent("cloudhal owner transfer");
  });

  it("warns an Owner with no way back in", async () => {
    await team([member("owner", { passwordless: true, passkeys: 2 })], {
      counts: { accounts: 1, lockedOut: 0, ownerAtRisk: true },
    });
    expect(await screen.findByTestId("members-owner-at-risk")).toHaveTextContent(
      "Nothing could let you back in",
    );
    expect(screen.queryByTestId("members-locked-out")).toBeNull();
  });

  it("shows no warning when passwordless accounts are fine", async () => {
    await team([member("owner"), member("editor", { passwordless: true, passkeys: 1 })], {
      counts: { accounts: 1, lockedOut: 0, ownerAtRisk: false },
    });
    expect(screen.queryByTestId("members-locked-out")).toBeNull();
    expect(screen.queryByTestId("members-owner-at-risk")).toBeNull();
  });

  it("shows nothing to an Editor, whom the server sends neither marks nor counts", async () => {
    const plain = (role: Member["role"]) => {
      const { passkeys: _, email: __, ...m } = member(role);
      return m;
    };
    await team([plain("owner"), plain("editor"), plain("author")], { role: "editor" });
    expect(document.querySelector("[data-passwordless]")).toBeNull();
    expect(screen.queryByTestId("members-locked-out")).toBeNull();
  });
});

describe("removing the passkeys of a member without a password", { timeout: 45_000 }, () => {
  const path = `/api/members/${USER_IDS.editor}/passkeys`;
  const removal = (mailed: boolean): Route =>
    on("DELETE", path, {
      status: 200,
      body: {
        userId: USER_IDS.editor,
        removed: 2,
        resetLink: {
          url: "http://studio.test/reset-password#chrst_once",
          expiresAt: "2099-01-01T00:00:00Z",
          mailed,
        },
      },
    });

  it("says they are signed out and get a link, then shows it once, with the focus on it", async () => {
    const fetch = await team(
      [member("owner"), member("editor", { passwordless: true, passkeys: 2 })],
      { routes: [removal(false)] },
    );
    await choose(USER_IDS.editor, "Remove passkeys…");
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("All 2 of their passkeys stop working at once.");
    expect(dialog).toHaveTextContent("They're signed out on every device.");
    expect(dialog).toHaveTextContent("You get that link here, once.");
    expect(dialog).not.toHaveTextContent("still sign in with their password");
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove passkeys" }));
    const reveal = await screen.findByTestId("reset-reveal");
    expect(reveal).toHaveTextContent("http://studio.test/reset-password#chrst_once");
    expect(reveal).toHaveTextContent("You won't see this link again");
    expect(reveal).toHaveTextContent("The link was not emailed. Send it to Ece privately");
    expect(within(reveal).getByRole("button", { name: /copy/i })).toBeInTheDocument();
    expect(document.activeElement).toBe(reveal);
    fireEvent.click(screen.getByRole("button", { name: "I've copied the link" }));
    await waitFor(() => expect(screen.queryByText(/chrst_once/)).toBeNull());
    expect(sent(fetch, "DELETE", path)).toBe(1);
    // Gone for good: the dialog starts over.
    await choose(USER_IDS.editor, "Remove passkeys…");
    expect(await screen.findByTestId("remove-passkeys")).toBeInTheDocument();
    expect(screen.queryByText(/chrst_once/)).toBeNull();
  });

  it("says when the link was mailed, even if the list didn't know the account had no password", async () => {
    await team([member("owner"), member("editor", { passkeys: 2 })], { routes: [removal(true)] });
    await choose(USER_IDS.editor, "Remove passkeys…");
    fireEvent.click(await screen.findByRole("button", { name: "Remove passkeys" }));
    expect(await screen.findByTestId("reset-reveal")).toHaveTextContent(
      "We emailed the link to editor@example.com.",
    );
  });
});

describe("an Owner without a password", { timeout: 45_000 }, () => {
  const refused: Reply = {
    status: 409,
    body: { error: "owner_recovery_required", message: "a message for developers" },
  };
  const members = [
    member("owner", { passwordless: true, passkeys: 2 }),
    member("administrator"),
    member("editor"),
  ];

  it("is told why their only Administrator can't be removed", async () => {
    await team(members, {
      password: false,
      routes: [on("DELETE", `/api/members/${USER_IDS.administrator}`, refused)],
    });
    await choose(USER_IDS.administrator, "Remove from team…");
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /^Remove/ }));
    expect(
      await screen.findByText(/this is the only Administrator who could help you back in/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/a message for developers/)).toBeNull();
  });

  it("transfers ownership with a passkey, and sees no password field", async () => {
    const path = "/api/members/transfer-ownership";
    const replies: Reply[] = [
      { status: 403, body: { error: "passkey_sign_in_required", message: "for developers" } },
      { status: 200, body: { from: USER_IDS.owner, to: USER_IDS.administrator } },
    ];
    const fetch = await team(members, {
      password: false,
      routes: [on("POST", path, () => replies.shift() as Reply)],
    });
    await choose(USER_IDS.administrator, "Transfer ownership…");
    const body = await screen.findByTestId("transfer-ownership");
    expect(
      await within(body).findByText(/your browser asks for your passkey instead/),
    ).toBeInTheDocument();
    expect(document.querySelector('input[type="password"]')).toBeNull();
    const submit = screen.getByRole("button", { name: "Transfer ownership" });
    fireEvent.click(submit);
    expect(await screen.findByText(/confirm with your passkey/)).toBeInTheDocument();
    fireEvent.click(submit);
    expect(await screen.findByText("Ownership transferred")).toBeInTheDocument();
    expect(stepUp.confirm).toHaveBeenCalledTimes(2);
    expect(bodyOf(fetch, "POST", path)).toEqual({ userId: USER_IDS.administrator });
  });
});
