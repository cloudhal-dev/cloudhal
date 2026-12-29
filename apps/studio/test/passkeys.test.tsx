/**
 * Account › Passkeys, "Set a new password", the shell's prompt and notice (RFC-0060 §2–§4, #795).
 * The WebAuthn ceremony itself is the plugin's; here `addPasskey` is a stub.
 */
import { Toasty } from "@cloudhal/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PasskeyNotices } from "../src/components/PasskeyNotices.tsx";
import { I18nProvider } from "../src/i18n/index.tsx";
import { ApiRequestError } from "../src/lib/api/http.ts";
import type { PasskeyView } from "../src/lib/api.ts";
import {
  dismissPrompt,
  markPromptShown,
  openedByPasskeyRecently,
  otherHost,
  passkeyProblem,
  promptDue,
} from "../src/lib/passkeys.ts";
import { AccountPage } from "../src/routes/AccountPage.tsx";

const navigate = vi.fn();
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => navigate,
}));

const account = vi.hoisted(() => ({
  current: vi.fn(),
  sessions: vi.fn(),
  revokeSession: vi.fn(),
  revokeOtherSessions: vi.fn(),
  changePassword: vi.fn(),
  updateName: vi.fn(),
}));
vi.mock("../src/lib/auth.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/auth.ts")>()),
  account,
}));
const addPasskey = vi.hoisted(() => vi.fn());
vi.mock("../src/lib/passkey-client.ts", () => ({ addPasskey }));

function wrap(children: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <I18nProvider initialLocale="en">
      <QueryClientProvider client={qc}>
        <Toasty>{children}</Toasty>
      </QueryClientProvider>
    </I18nProvider>
  );
}

type Reply = { status: number; body?: unknown };
type Route = (url: string, init?: RequestInit) => Reply | undefined;
function serve(route: Route) {
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const r = route(url, init) ?? { status: 404, body: { error: "not_found", message: url } };
    return new Response(r.status === 204 ? null : JSON.stringify(r.body ?? {}), {
      status: r.status,
      headers: { "content-type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}
const callsTo = (fn: ReturnType<typeof serve>, method: string, path: string) =>
  fn.mock.calls.filter(([u, i]) => u === path && (i?.method ?? "GET") === method);

const INSTANCE = (passkeys: boolean) => ({
  signUp: "first-user",
  features: {
    agentKeys: true,
    mcp: true,
    activity: true,
    previewLinks: false,
    deployTransfer: false,
    passkeys,
  },
});

const now = new Date().toISOString();
const PASSKEYS: PasskeyView[] = [
  {
    id: "pk_1",
    name: "MacBook",
    createdAt: "2026-10-02T10:00:00Z",
    lastUsedAt: "2026-10-05T10:00:00Z",
    rpId: window.location.hostname,
    backedUp: true,
    aaguid: null,
  },
  {
    id: "pk_2",
    name: "YubiKey",
    createdAt: "2026-10-03T10:00:00Z",
    lastUsedAt: null,
    rpId: "old.example.com",
    backedUp: false,
    aaguid: null,
  },
];

let session = { id: "s1", token: "tok_current", createdAt: "2026-10-08T09:00:00Z" };
beforeEach(() => {
  for (const fn of Object.values(account)) fn.mockReset();
  addPasskey.mockReset();
  navigate.mockReset();
  localStorage.clear();
  session = { id: "s1", token: "tok_current", createdAt: "2026-10-08T09:00:00Z" };
  account.current.mockImplementation(async () => ({
    user: { id: "u1", name: "Ada", email: "ada@example.com", createdAt: "2026-10-01T00:00:00Z" },
    session: { ...session, updatedAt: session.createdAt, expiresAt: "2099-01-01T00:00:00Z" },
  }));
  account.sessions.mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function server(
  options: { on?: boolean; items?: PasskeyView[]; added?: PasskeyView[]; routes?: Route } = {},
) {
  const { on = true, items = PASSKEYS, added = [], routes } = options;
  return serve((url, init) => {
    const extra = routes?.(url, init);
    if (extra) return extra;
    if (url === "/api/instance") return { status: 200, body: INSTANCE(on) };
    if (url === "/api/me")
      return { status: 200, body: { actor: { kind: "human", id: "user_u1aaaa", name: "Ada" } } };
    if (url === "/api/account/passkeys" && (init?.method ?? "GET") === "GET")
      return { status: 200, body: { items, addedSinceLastSignIn: added } };
    return undefined;
  });
}

const sectionCard = async () => {
  await screen.findByText("MacBook", {}, { timeout: 15_000 });
  return document.getElementById("passkeys") as HTMLElement;
};

describe("passkey helpers", () => {
  it("knows when the session was opened by a passkey in the last 15 minutes", () => {
    const start = "2026-10-08T09:00:00Z";
    const at = Date.parse(start);
    const used = [{ lastUsedAt: "2026-10-08T09:00:20Z" }];
    expect(openedByPasskeyRecently(used, start, at + 60_000)).toBe(true);
    expect(openedByPasskeyRecently(used, start, at + 16 * 60_000)).toBe(false);
    expect(openedByPasskeyRecently([{ lastUsedAt: "2026-10-08T08:00:00Z" }], start, at)).toBe(
      false,
    );
    expect(openedByPasskeyRecently([{ lastUsedAt: null }], start, at)).toBe(false);
    expect(openedByPasskeyRecently(used, undefined, at)).toBe(false);
  });

  it("names another host only when it differs", () => {
    expect(otherHost({ rpId: "studio.test" }, "studio.test")).toBeNull();
    expect(otherHost({ rpId: "old.test" }, "studio.test")).toBe("old.test");
    expect(otherHost({ rpId: null }, "studio.test")).toBeNull();
  });

  it("reads the codes Studio words itself", () => {
    const err = (code: string) => new ApiRequestError(403, { error: code, message: "" });
    expect(passkeyProblem(err("fresh_sign_in_required"))).toBe("fresh");
    expect(passkeyProblem(err("passkey_limit"))).toBe("limit");
    expect(passkeyProblem(err("ERROR_CEREMONY_ABORTED"))).toBe("cancelled");
    expect(passkeyProblem(err("rank"))).toBeUndefined();
    expect(passkeyProblem(new Error("x"))).toBeUndefined();
  });

  it("offers the prompt during one sign-in, until dismissed", () => {
    expect(promptDue("u1", "s1")).toBe(true);
    markPromptShown("u1", "s1");
    expect(promptDue("u1", "s1")).toBe(true);
    expect(promptDue("u1", "s2")).toBe(false);
    expect(promptDue("u2", "s2")).toBe(true);
    dismissPrompt("u2");
    expect(promptDue("u2", "s2")).toBe(false);
  });
});

describe("Account › Passkeys (RFC-0060 §2)", { timeout: 45_000 }, () => {
  it("lists passkeys with where they work and whether they sync", async () => {
    server();
    render(wrap(<AccountPage />));
    const card = await sectionCard();
    expect(within(card).getByText("2 passkeys")).toBeInTheDocument();
    const mac = card.querySelector('[data-passkey-id="pk_1"]') as HTMLElement;
    const key = card.querySelector('[data-passkey-id="pk_2"]') as HTMLElement;
    expect(within(mac).getByText("Synced")).toBeInTheDocument();
    expect(within(mac).queryByText(/Works on/)).toBeNull();
    expect(within(key).getByText("This device only")).toBeInTheDocument();
    expect(within(key).getByText("Works on old.example.com")).toBeInTheDocument();
    expect(within(key).getByText("Never")).toBeInTheDocument();
    // In the table of contents, before Sessions.
    const toc = screen.getAllByRole("link").map((a) => a.textContent);
    expect(toc.indexOf("Passkeys")).toBeGreaterThan(-1);
    expect(toc.indexOf("Passkeys")).toBeLessThan(toc.indexOf("Active sessions"));
  });

  it("shows nothing about passkeys when the server has them off", async () => {
    const fetch = server({ on: false });
    render(wrap(<AccountPage />));
    await screen.findByText("Owner only", {}, { timeout: 15_000 });
    expect(document.getElementById("passkeys")).toBeNull();
    // Asked once all the same: an account without a password is locked out there (phase 5).
    expect(callsTo(fetch, "GET", "/api/account/passkeys")).toHaveLength(1);
    expect(screen.queryByText("Sign in with passkeys only")).toBeNull();
  });

  it("renames a passkey in a dialog", async () => {
    const fetch = server({
      routes: (url, init) =>
        url === "/api/account/passkeys/pk_1" && init?.method === "PATCH"
          ? { status: 200, body: { ...PASSKEYS[0], name: "Work laptop" } }
          : undefined,
    });
    render(wrap(<AccountPage />));
    const card = await sectionCard();
    fireEvent.click(within(card).getByRole("button", { name: "Actions for MacBook" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Rename" }));
    const input = await screen.findByRole("textbox", { name: "Name" });
    expect(input).toHaveValue("MacBook");
    fireEvent.change(input, { target: { value: "Work laptop" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(callsTo(fetch, "PATCH", "/api/account/passkeys/pk_1")).toHaveLength(1),
    );
    const [, init] = callsTo(fetch, "PATCH", "/api/account/passkeys/pk_1")[0] ?? [];
    expect(JSON.parse(String(init?.body))).toEqual({ name: "Work laptop" });
  });

  it("asks for a fresh sign-in when removing needs one", async () => {
    server({
      routes: (url, init) =>
        url === "/api/account/passkeys/pk_2" && init?.method === "DELETE"
          ? {
              status: 403,
              body: { error: "fresh_sign_in_required", message: "removing a passkey needs…" },
            }
          : undefined,
    });
    render(wrap(<AccountPage />));
    const card = await sectionCard();
    fireEvent.click(within(card).getByRole("button", { name: "Actions for YubiKey" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Remove" }));
    expect(await screen.findByText("Remove this passkey?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove passkey" }));
    const banner = await screen.findByTestId("passkeys-fresh-sign-in");
    expect(banner).toHaveTextContent("Sign in again to change your passkeys");
  });

  it("adds a passkey with a suggested name, where the browser can", async () => {
    vi.stubGlobal("PublicKeyCredential", function PublicKeyCredential() {});
    addPasskey.mockResolvedValue(undefined);
    server();
    render(wrap(<AccountPage />));
    const card = await sectionCard();
    fireEvent.click(within(card).getByRole("button", { name: "Add a passkey" }));
    const input = await screen.findByRole("textbox", { name: "Name" });
    expect((input as HTMLInputElement).value).not.toBe("");
    fireEvent.change(input, { target: { value: "Phone" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(addPasskey).toHaveBeenCalledWith("Phone"));
    expect(await screen.findByText("Passkey added")).toBeInTheDocument();
  });

  it("shows the sign-in banner when adding needs a fresh sign-in, and words other failures", async () => {
    vi.stubGlobal("PublicKeyCredential", function PublicKeyCredential() {});
    addPasskey.mockRejectedValueOnce(
      new ApiRequestError(409, { error: "passkey_limit", message: "at most 10" }),
    );
    addPasskey.mockRejectedValueOnce(
      new ApiRequestError(403, { error: "fresh_sign_in_required", message: "" }),
    );
    server();
    render(wrap(<AccountPage />));
    const card = await sectionCard();
    fireEvent.click(within(card).getByRole("button", { name: "Add a passkey" }));
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    expect(await screen.findByText(/An account can have at most 10 passkeys/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByTestId("passkeys-fresh-sign-in")).toBeInTheDocument();
  });

  it("has no Add button where the browser has no WebAuthn", async () => {
    vi.stubGlobal("PublicKeyCredential", undefined);
    server();
    render(wrap(<AccountPage />));
    const card = await sectionCard();
    expect(within(card).queryByRole("button", { name: "Add a passkey" })).toBeNull();
    expect(within(card).getByText(/This browser can't create passkeys/)).toBeInTheDocument();
  });
});

describe("Set a new password after a passkey sign-in (RFC-0060 §4)", { timeout: 45_000 }, () => {
  it("is offered only right after a passkey sign-in, and posts the new password", async () => {
    session = { id: "s1", token: "tok_current", createdAt: now };
    const fetch = server({
      items: [{ ...(PASSKEYS[0] as PasskeyView), lastUsedAt: now }],
      routes: (url, init) =>
        url === "/api/account/passkeys/password" && init?.method === "POST"
          ? { status: 204 }
          : undefined,
    });
    render(wrap(<AccountPage />));
    const offer = await screen.findByTestId("passkey-password", {}, { timeout: 15_000 });
    fireEvent.click(within(offer).getByRole("button", { name: "Set a new password" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Set password" }));
    expect(await within(dialog).findByText("Enter a new password")).toBeInTheDocument();
    const [next, confirm] = Array.from(
      dialog.querySelectorAll<HTMLInputElement>('input[autocomplete="new-password"]'),
    );
    fireEvent.change(next as HTMLInputElement, { target: { value: "a-new-password" } });
    fireEvent.change(confirm as HTMLInputElement, { target: { value: "a-new-password" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Set password" }));
    await waitFor(() =>
      expect(callsTo(fetch, "POST", "/api/account/passkeys/password")).toHaveLength(1),
    );
    const [, init] = callsTo(fetch, "POST", "/api/account/passkeys/password")[0] ?? [];
    expect(JSON.parse(String(init?.body))).toEqual({ password: "a-new-password" });
    expect(await screen.findByText("Password set")).toBeInTheDocument();
  });

  it("is not offered after a password sign-in", async () => {
    session = { id: "s1", token: "tok_current", createdAt: now };
    server();
    render(wrap(<AccountPage />));
    await sectionCard();
    expect(screen.queryByTestId("passkey-password")).toBeNull();
  });
});

describe("the shell's passkey prompt and notice (RFC-0060 §3, §4)", { timeout: 45_000 }, () => {
  it("names passkeys added since the last sign-in until dismissed", async () => {
    server({ added: [PASSKEYS[1] as PasskeyView] });
    render(wrap(<PasskeyNotices />));
    const notice = await screen.findByTestId("passkey-notice", {}, { timeout: 15_000 });
    expect(notice).toHaveTextContent("A passkey was added since your last sign-in: YubiKey");
    fireEvent.click(within(notice).getByRole("button", { name: "Review passkeys" }));
    expect(navigate).toHaveBeenCalledWith({ to: "/account", hash: "passkeys" });
    fireEvent.click(within(notice).getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(screen.queryByTestId("passkey-notice")).toBeNull());
  });

  it("offers a passkey to someone without one, once, where the browser can", async () => {
    vi.stubGlobal("PublicKeyCredential", function PublicKeyCredential() {});
    server({ items: [] });
    const { unmount } = render(wrap(<PasskeyNotices />));
    const prompt = await screen.findByTestId("passkey-prompt", {}, { timeout: 15_000 });
    fireEvent.click(within(prompt).getByRole("button", { name: "Not now" }));
    await waitFor(() => expect(screen.queryByTestId("passkey-prompt")).toBeNull());
    unmount();
    render(wrap(<PasskeyNotices />));
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.queryByTestId("passkey-prompt")).toBeNull();
  });

  it("shows neither when the server has passkeys off", async () => {
    vi.stubGlobal("PublicKeyCredential", function PublicKeyCredential() {});
    const fetch = server({ on: false, items: [] });
    render(wrap(<PasskeyNotices />));
    await waitFor(() => expect(callsTo(fetch, "GET", "/api/instance")).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.queryByTestId("passkey-prompt")).toBeNull();
    expect(callsTo(fetch, "GET", "/api/account/passkeys")).toHaveLength(0);
  });
});
