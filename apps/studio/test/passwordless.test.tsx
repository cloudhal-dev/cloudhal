/**
 * Account › Password without a password (RFC-0060 phase 5, #948): turning it off (what it needs,
 * what is missing, how the person gets back in, every refusal of the server), the account that
 * has none, setting one again, and the last way in. The WebAuthn prompt is a stub; the server's
 * half is `packages/api/test/passwordless*.test.ts`.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PasswordSection } from "../src/components/AccountPassword.tsx";
import { PasskeyNotices } from "../src/components/PasskeyNotices.tsx";
import { PasskeysSection } from "../src/components/PasskeysSection.tsx";
import { ApiRequestError } from "../src/lib/api/http.ts";
import type { Member, PasskeyView, Role } from "../src/lib/api.ts";
import { enoughPasskeys, wayBack } from "../src/lib/passwordless.ts";
import { INSTANCE, meFor, type Reply, serve, wrap } from "./roles-fixtures.tsx";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => vi.fn(),
}));
const stepUp = vi.hoisted(() => ({ confirm: vi.fn() }));
vi.mock("../src/lib/step-up.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/step-up.ts")>()),
  confirmWithPasskey: () => stepUp.confirm(),
}));
const session = vi.hoisted(() => ({ createdAt: "2026-10-08T09:00:00Z" }));
vi.mock("../src/lib/auth.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/lib/auth.ts")>();
  const current = async () => ({
    user: { id: "u1", name: "Ada", email: "ada@example.com", createdAt: "2026-10-01T00:00:00Z" },
    session: {
      id: "s1",
      token: "t1",
      createdAt: session.createdAt,
      updatedAt: session.createdAt,
      expiresAt: "2099-01-01T00:00:00Z",
    },
  });
  return { ...real, account: { ...real.account, current, sessions: async () => [] } };
});

const passkey = (id: string, over: Partial<PasskeyView> = {}): PasskeyView => ({
  id,
  name: id,
  createdAt: "2026-10-02T10:00:00Z",
  lastUsedAt: null,
  rpId: window.location.hostname,
  backedUp: false,
  aaguid: null,
  ...over,
});
const SYNCED = passkey("Phone", { backedUp: true });
const admin = (id: string): Member => ({
  userId: id,
  actorId: `user_${id}`,
  name: id,
  role: "administrator",
  joinedAt: "2026-10-01T10:00:00Z",
});

interface Studio {
  role?: Role;
  mail?: boolean;
  passkeysOn?: boolean;
  password?: boolean;
  items?: PasskeyView[];
  members?: Member[];
  /** Answers of `DELETE /api/account/password`, in order; 204 after the last. */
  off?: Reply[];
}

/** The account's server: it changes state as the real one does. */
function studio(o: Studio = {}) {
  const state = {
    role: "editor" as Role,
    mail: true,
    passkeysOn: true,
    password: true,
    items: [SYNCED],
    members: [] as Member[],
    off: [] as Reply[],
    ...o,
  };
  const fetch = serve((url, init) => {
    const call = `${init?.method ?? "GET"} ${url.split("?")[0]}`;
    switch (call) {
      case "GET /api/me":
        return { status: 200, body: meFor(state.role) };
      case "GET /api/instance":
        return {
          status: 200,
          body: {
            ...INSTANCE,
            features: { ...INSTANCE.features, passkeys: state.passkeysOn },
            passwordReset: state.mail ? ["admin-link", "email"] : ["admin-link"],
          },
        };
      case "GET /api/members":
        return { status: 200, body: { items: state.members } };
      case "GET /api/account/passkeys":
        return {
          status: 200,
          body: { items: state.items, addedSinceLastSignIn: [], password: state.password },
        };
      case "DELETE /api/account/password": {
        const refusal = state.off.shift();
        if (refusal) return refusal;
        state.password = false;
        return { status: 204 };
      }
      case "POST /api/account/passkeys/password":
        state.password = true;
        return { status: 204 };
      case "DELETE /api/account/passkeys/Phone":
        return { status: 409, body: { error: "last_way_in", message: "the only way in" } };
    }
    return undefined;
  });
  return {
    state,
    calls: (method: string, path: string) =>
      fetch.mock.calls.filter(([u, i]) => u === path && (i?.method ?? "GET") === method).length,
  };
}

const refuse = (status: number, error: string): Reply => ({
  status,
  body: { error, message: "a message for developers" },
});
const OFF = "/api/account/password";

/** Opens "Turn your password off?" and answers its parts. */
async function openDialog() {
  render(wrap(<PasswordSection />));
  fireEvent.click(
    await screen.findByRole("button", { name: "Turn password off…" }, { timeout: 15_000 }),
  );
  const dialog = await screen.findByRole("alertdialog");
  await waitFor(() => expect(dialog.querySelector('[class*="skeleton"]')).toBeNull());
  return dialog;
}
const submit = (dialog: HTMLElement) =>
  within(dialog).getByRole("button", { name: "Turn password off" });
const ready = (dialog: HTMLElement) => waitFor(() => expect(submit(dialog)).toBeEnabled());

beforeEach(() => {
  vi.stubGlobal("PublicKeyCredential", function PublicKeyCredential() {});
  stepUp.confirm.mockReset().mockResolvedValue("confirmed");
  session.createdAt = "2026-10-08T09:00:00Z";
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the server's rules, as Studio explains them", () => {
  it("counts only passkeys of this host, and one synced passkey as enough (P1)", () => {
    const here = { rpId: "studio.test", backedUp: false };
    const away = { rpId: "old.test", backedUp: true };
    expect(enoughPasskeys([], "studio.test")).toBe(false);
    expect(enoughPasskeys([here, away], "studio.test")).toBe(false);
    expect(enoughPasskeys([here, here], "studio.test")).toBe(true);
    expect(enoughPasskeys([{ ...here, backedUp: true }], "studio.test")).toBe(true);
  });

  it("names the way back by role, mail and Administrators (P2, P5)", () => {
    const of = (owner: boolean, mail: boolean, administrators: number) =>
      wayBack({ owner, mail, administrators });
    expect(of(false, true, 0)).toBe("mail");
    expect(of(false, false, 0)).toBe("administrator");
    expect(of(true, true, 0)).toBe("ownerMail");
    expect(of(true, false, 1)).toBe("ownerTransfer");
    expect(of(true, false, 0)).toBe("none");
  });
});

describe("turning the password off", { timeout: 45_000 }, () => {
  it("says what it needs, what changes and the way back, asks for the passkey, then turns it off", async () => {
    const s = studio();
    const dialog = await openDialog();
    await ready(dialog);
    expect(dialog).toHaveTextContent("Done: Two passkeys that work here, or one marked “Synced”.");
    expect(dialog).toHaveTextContent("Your password stops working at once");
    expect(dialog).toHaveTextContent("Devices that are signed in stay signed in.");
    expect(dialog).toHaveTextContent("We email a link to ada@example.com");
    expect(dialog).toHaveTextContent("your browser asks for your passkey");
    fireEvent.click(submit(dialog));
    expect(await screen.findByText("Your password is off")).toBeInTheDocument();
    expect(stepUp.confirm).toHaveBeenCalledOnce();
    expect(s.calls("DELETE", OFF)).toBe(1);
    // The section is now the other one, and has the focus the dialog's button lost.
    expect(await screen.findByText("Passkey only")).toBeInTheDocument();
    expect(screen.queryByLabelText("Current password")).toBeNull();
    await waitFor(() => expect(document.activeElement?.id).toBe("password"));
  });

  it("asks for no passkey when one opened this session just now", async () => {
    session.createdAt = new Date().toISOString();
    const s = studio({ items: [{ ...SYNCED, lastUsedAt: session.createdAt }] });
    const dialog = await openDialog();
    await ready(dialog);
    expect(dialog).not.toHaveTextContent("your browser asks for your passkey");
    fireEvent.click(submit(dialog));
    await waitFor(() => expect(s.calls("DELETE", OFF)).toBe(1));
    expect(stepUp.confirm).not.toHaveBeenCalled();
  });

  it.each([
    ["one device-only passkey", [passkey("Key")]],
    ["a synced passkey of another address", [passkey("Old", { rpId: "old.test", backedUp: true })]],
    ["no passkey", []],
  ])("can't be confirmed with %s, and says what to add", async (_, items) => {
    studio({ items });
    const dialog = await openDialog();
    await within(dialog).findByText(/We email a link to/);
    expect(dialog).toHaveTextContent("Missing: Two passkeys that work here");
    expect(dialog).toHaveTextContent("Add a passkey on a second device");
    expect(submit(dialog)).toBeDisabled();
  });

  it("can't be confirmed in a browser without passkeys", async () => {
    vi.stubGlobal("PublicKeyCredential", undefined);
    studio();
    const dialog = await openDialog();
    await within(dialog).findByText(/We email a link to/);
    expect(dialog).toHaveTextContent("Open Studio in another one.");
    expect(submit(dialog)).toBeDisabled();
  });

  it("stops the Owner whom nobody could let back in (P5)", async () => {
    studio({ role: "owner", mail: false });
    const dialog = await openDialog();
    expect(
      await within(dialog).findByText(/Make somebody an Administrator, or set up email/),
    ).toBeInTheDocument();
    expect(submit(dialog)).toBeDisabled();
  });

  it.each<[string, Studio, RegExp]>([
    ["a member, no mail", { mail: false }, /Ask an Administrator or the Owner for a reset link/],
    ["the Owner, mail", { role: "owner" }, /Nobody in Studio can make such a link for the Owner/],
    [
      "the Owner, no mail, an Administrator",
      { role: "owner", mail: false, members: [admin("Bob")] },
      /cloudhal owner transfer.*come back as an Administrator/,
    ],
  ])("explains the way back of %s", async (_, o, words) => {
    studio(o);
    const dialog = await openDialog();
    expect(await within(dialog).findByText(words)).toBeInTheDocument();
    await ready(dialog);
  });

  it.each([
    [409, "passkeys_required", /Add a passkey on a second device/],
    [409, "owner_recovery_required", /Make somebody an Administrator, or set up email/],
    [409, "passkeys_unavailable", /Passkeys are now off on this Studio/],
    [409, "conflict", /Your account changed at the same moment/],
    [403, "passkey_sign_in_required", /Press the button again and confirm with your passkey/],
  ])("answers %i %s with what to do, and can be tried again", async (status, code, words) => {
    const s = studio({ off: [refuse(status, code)] });
    const dialog = await openDialog();
    await ready(dialog);
    fireEvent.click(submit(dialog));
    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't turn your password off");
    expect(alert).toHaveTextContent(words);
    expect(alert).not.toHaveTextContent("a message for developers");
    await waitFor(() => expect(document.activeElement).toBe(alert));
    await ready(dialog);
    fireEvent.click(submit(dialog));
    expect(await screen.findByText("Your password is off")).toBeInTheDocument();
    expect(s.calls("DELETE", OFF)).toBe(2);
  });

  it("asks for the passkey after `fresh_sign_in_required`, even when it thought it needn't", async () => {
    session.createdAt = new Date().toISOString();
    studio({
      items: [{ ...SYNCED, lastUsedAt: session.createdAt }],
      off: [refuse(403, "fresh_sign_in_required")],
    });
    const dialog = await openDialog();
    await ready(dialog);
    fireEvent.click(submit(dialog));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(/confirm with your passkey/);
    expect(stepUp.confirm).not.toHaveBeenCalled();
    fireEvent.click(submit(dialog));
    await waitFor(() => expect(stepUp.confirm).toHaveBeenCalledOnce());
  });

  it("closes when the password was already off (`password_not_set`)", async () => {
    const s = studio({ off: [refuse(409, "password_not_set")] });
    const dialog = await openDialog();
    await ready(dialog);
    s.state.password = false;
    fireEvent.click(submit(dialog));
    expect(await screen.findByText("Your password was already off.")).toBeInTheDocument();
    expect(await screen.findByText("Passkey only")).toBeInTheDocument();
  });

  it("does nothing when the passkey prompt is closed", async () => {
    stepUp.confirm.mockRejectedValueOnce(
      new ApiRequestError(400, { error: "ERROR_CEREMONY_ABORTED", message: "" }),
    );
    const s = studio();
    const dialog = await openDialog();
    await ready(dialog);
    fireEvent.click(submit(dialog));
    expect(await within(dialog).findByRole("alert")).toBeInTheDocument();
    expect(s.calls("DELETE", OFF)).toBe(0);
  });

  it("isn't offered where passkeys are off", async () => {
    studio({ passkeysOn: false });
    render(wrap(<PasswordSection />));
    expect(await screen.findByLabelText("Current password")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Turn password off…" })).toBeNull();
  });
});

describe("an account without a password", { timeout: 45_000 }, () => {
  it("shows its state and the way back, and sets a password after the passkey prompt", async () => {
    const s = studio({ password: false });
    render(wrap(<PasswordSection />));
    expect(await screen.findByText("Passkey only", {}, { timeout: 15_000 })).toBeInTheDocument();
    expect(screen.getByText(/This account has no password/)).toBeInTheDocument();
    expect(await screen.findByText(/We email a link to ada@example.com/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Set a password" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Your passkeys keep working.");
    for (const input of dialog.querySelectorAll('input[autocomplete="new-password"]'))
      fireEvent.change(input, { target: { value: "a-new-password" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Set password" }));
    expect(await screen.findByLabelText("Current password")).toBeInTheDocument();
    expect(stepUp.confirm).toHaveBeenCalledOnce();
    expect(s.calls("POST", "/api/account/passkeys/password")).toBe(1);
  });

  it.each<[string, Studio]>([
    ["passkeys are off", { passkeysOn: false }],
    ["Studio moved", { items: [passkey("Old", { rpId: "old.test" })] }],
  ])("warns before a sign-out for good when %s", async (_, o) => {
    studio({ password: false, ...o });
    render(wrap(<PasswordSection />));
    const alert = await screen.findByRole("alert", {}, { timeout: 15_000 });
    expect(alert).toHaveTextContent("If you sign out now, you can't sign in again");
    expect(screen.queryByRole("button", { name: "Set a password" })).toBeNull();
    expect(await screen.findByText(/We email a link to/)).toBeInTheDocument();
  });

  it("warns the Owner whom nothing could let back in", async () => {
    studio({ role: "owner", mail: false, password: false });
    render(wrap(<PasswordSection />));
    expect(await screen.findByText(/Nothing could let you back in/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Set a password" })).toBeInTheDocument();
  });

  it("explains why the last passkey can't be removed (`last_way_in`)", async () => {
    studio({ password: false });
    render(wrap(<PasskeysSection />));
    expect(
      await screen.findByText(/your passkeys are your only way in/, {}, { timeout: 15_000 }),
    ).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Actions for Phone" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Remove" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove passkey" }));
    expect(
      await screen.findByText(/Add another passkey or set a password first/),
    ).toBeInTheDocument();
  });

  it("is told to sign out other sessions, not to change a password, about an unknown passkey", async () => {
    serve((url) =>
      url === "/api/account/passkeys"
        ? {
            status: 200,
            body: { items: [SYNCED], addedSinceLastSignIn: [SYNCED], password: false },
          }
        : url === "/api/instance"
          ? {
              status: 200,
              body: { ...INSTANCE, features: { ...INSTANCE.features, passkeys: true } },
            }
          : undefined,
    );
    render(wrap(<PasskeyNotices />));
    const notice = await screen.findByTestId("passkey-notice", {}, { timeout: 15_000 });
    expect(notice).toHaveTextContent("remove it and sign out your other sessions");
    expect(notice).not.toHaveTextContent("change your password");
  });
});
