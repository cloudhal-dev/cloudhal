/**
 * RFC-0060 §5 and §7 (#796): `/login`'s passkey sign-in. Autofill starts only where the server
 * offers passkeys and the browser offers conditional mediation, and is cancelled on a switch to
 * sign-up and on a password submit; the button signs in and goes where a password sign-in goes
 * (the OAuth consent screen with `oauth_query`); "Last used" names the method. Without WebAuthn
 * the page is what it was. The ceremony itself (`lib/passkey-client.ts`) is a stub here; the API
 * half is `packages/api/test/passkey-oauth.test.ts`, the browser half `scripts/passkey-browser.ts`.
 */
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiRequestError } from "../src/lib/api/http.ts";
import { LAST_LOGIN_METHOD_COOKIE } from "../src/lib/auth.ts";
import { safeRedirect } from "../src/lib/login-redirect.ts";
import { forgetSession } from "../src/lib/session-cache.ts";
import { LoginPage } from "../src/routes/LoginPage.tsx";
import { wrap } from "./roles-fixtures.tsx";

/** Better Auth's client keeps the `fetch` it saw at import, so a forwarding one goes in first. */
const fetchStub = vi.hoisted(() => {
  const stub: { impl?: typeof fetch } = {};
  const real = globalThis.fetch;
  globalThis.fetch = ((...args: Parameters<typeof fetch>) =>
    (stub.impl ?? real)(...args)) as typeof fetch;
  return stub;
});

const signInWithPasskey = vi.hoisted(() => vi.fn());
vi.mock("../src/lib/passkey-client.ts", () => ({ signInWithPasskey }));

type Call = { autoFill: boolean; oauthQuery?: string; signal?: AbortSignal };
const calls = () => signInWithPasskey.mock.calls.map(([o]) => o as Call);

/** A ceremony that waits for the person until its signal is aborted (autofill). */
const pendingUntilAborted = (o: Call) =>
  new Promise((_, reject) => {
    o.signal?.addEventListener("abort", () =>
      reject(new ApiRequestError(400, { error: "ERROR_CEREMONY_ABORTED", message: "" })),
    );
  });

function server(passkeys: boolean) {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  const fetch = vi.fn(async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = url.replace(/^https?:\/\/[^/]+/, "").split("?")[0];
    if (path === "/api/auth/sign-in/email")
      return json({ code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" }, 401);
    // Signed out, as on the real page: `/api/instance` is members-only (RFC-0060 §5).
    if (path === "/api/instance") return json({ error: "unauthorized" }, 401);
    if (path === "/api/sign-in-options") return json({ passkeys });
    return json({ error: "not_found", message: path }, 404);
  });
  fetchStub.impl = fetch as unknown as typeof globalThis.fetch;
  return fetch;
}

/** WebAuthn in this "browser": `conditional` is what `isConditionalMediationAvailable` says. */
function webAuthn(conditional: boolean) {
  vi.stubGlobal(
    "PublicKeyCredential",
    Object.assign(function PublicKeyCredential() {}, {
      isConditionalMediationAvailable: async () => conditional,
    }),
  );
}

function renderAt(href: string) {
  const root = createRootRoute();
  const login = createRoute({
    getParentRoute: () => root,
    path: "/login",
    validateSearch: (s: Record<string, unknown>) => ({ redirect: safeRedirect(s.redirect) }),
    component: LoginPage,
  });
  const sites = createRoute({
    getParentRoute: () => root,
    path: "/sites",
    component: () => <span>sites</span>,
  });
  const router = createRouter({
    routeTree: root.addChildren([login, sites]),
    history: createMemoryHistory({ initialEntries: [href] }),
  });
  render(wrap(<RouterProvider router={router as never} />));
  return router;
}

/** The cookie the server's `last-login-method` plugin writes (`""` clears it). */
function lastUsedCookie(method: string) {
  const expiry = method ? "" : "; expires=Thu, 01 Jan 1970 00:00:00 UTC";
  // biome-ignore lint/suspicious/noDocumentCookie: the browser cookie the page reads, set as a server would
  document.cookie = `${LAST_LOGIN_METHOD_COOKIE}=${method}; path=/${expiry}`;
}

const emailField = () => screen.findByLabelText("Email");
const passkeyButton = () => screen.queryByRole("button", { name: /Sign in with a passkey/ });

beforeEach(() => {
  signInWithPasskey.mockReset();
  signInWithPasskey.mockImplementation(pendingUntilAborted);
});
afterEach(() => {
  cleanup();
  forgetSession();
  fetchStub.impl = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  lastUsedCookie("");
});

describe("without WebAuthn", () => {
  it("leaves the page as it was: no button, no autofill, the email field's hint unchanged", async () => {
    const fetch = server(true);
    renderAt("/login");
    const email = await emailField();
    await waitFor(() =>
      expect(fetch.mock.calls.some(([u]) => String(u).includes("/api/sign-in-options"))).toBe(true),
    );
    expect(email).toHaveAttribute("autocomplete", "username");
    expect(passkeyButton()).toBeNull();
    expect(signInWithPasskey).not.toHaveBeenCalled();
  });
});

describe("where the server offers no passkeys", () => {
  it("shows no button and starts no autofill, even with WebAuthn", async () => {
    webAuthn(true);
    const fetch = server(false);
    renderAt("/login");
    const email = await emailField();
    await waitFor(() =>
      expect(fetch.mock.calls.some(([u]) => String(u).includes("/api/sign-in-options"))).toBe(true),
    );
    expect(email).toHaveAttribute("autocomplete", "username");
    expect(passkeyButton()).toBeNull();
    expect(signInWithPasskey).not.toHaveBeenCalled();
  });
});

describe("autofill", () => {
  it("starts when both hold, with `webauthn` on the email field, and stops on a switch to sign-up", async () => {
    webAuthn(true);
    server(true);
    renderAt("/login");
    await waitFor(() => expect(signInWithPasskey).toHaveBeenCalledTimes(1));
    expect(calls()[0]).toMatchObject({ autoFill: true });
    expect(await emailField()).toHaveAttribute("autocomplete", "username webauthn");
    expect(passkeyButton()).not.toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: "Create account" }));
    await waitFor(() => expect(calls()[0]?.signal?.aborted).toBe(true));
    expect(await emailField()).toHaveAttribute("autocomplete", "email");
    expect(passkeyButton()).toBeNull();
    // A cancelled autofill says nothing.
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("is cancelled by a password submit and offered again when the password fails", async () => {
    webAuthn(true);
    server(true);
    renderAt("/login");
    await waitFor(() => expect(signInWithPasskey).toHaveBeenCalledTimes(1));
    fireEvent.change(await emailField(), { target: { value: "ada@example.test" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "wrong" } });
    fireEvent.submit(screen.getByTestId("login-form"));
    await waitFor(() => expect(calls()[0]?.signal?.aborted).toBe(true));
    await screen.findByRole("alert");
    await waitFor(() => expect(signInWithPasskey).toHaveBeenCalledTimes(2));
    expect(calls()[1]).toMatchObject({ autoFill: true });
  });

  it("does not start where the browser has no conditional mediation; the button is there", async () => {
    webAuthn(false);
    server(true);
    renderAt("/login");
    await waitFor(() => expect(passkeyButton()).not.toBeNull());
    expect(signInWithPasskey).not.toHaveBeenCalled();
  });

  it("signs in when the person picks a passkey, and goes on to the sites", async () => {
    webAuthn(true);
    server(true);
    signInWithPasskey.mockResolvedValueOnce({});
    renderAt("/login");
    expect(await screen.findByText("sites")).toBeInTheDocument();
  });
});

describe("the button", () => {
  it("cancels autofill, signs in and goes where the member was going", async () => {
    webAuthn(true);
    server(true);
    const router = renderAt("/login?redirect=%2Fsites");
    await waitFor(() => expect(signInWithPasskey).toHaveBeenCalledTimes(1));
    signInWithPasskey.mockResolvedValueOnce({});
    fireEvent.click(passkeyButton() as HTMLElement);
    await waitFor(() => expect(router.state.location.pathname).toBe("/sites"));
    expect(calls()[0]?.signal?.aborted).toBe(true);
    expect(calls()[1]).toMatchObject({ autoFill: false });
  });

  it("shows its own failure, in words", async () => {
    webAuthn(false);
    server(true);
    renderAt("/login");
    await waitFor(() => expect(passkeyButton()).not.toBeNull());
    signInWithPasskey.mockRejectedValueOnce(
      new ApiRequestError(400, { error: "ERROR_CEREMONY_ABORTED", message: "" }),
    );
    fireEvent.click(passkeyButton() as HTMLElement);
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("Couldn't sign in with a passkey")).toBeInTheDocument();
    expect(
      within(alert).getByText("No passkey was used. Try again, or sign in with your password."),
    ).toBeInTheDocument();
  });

  it("on the OAuth sign-in page sends the request along and follows the answer to consent", async () => {
    webAuthn(false);
    server(true);
    const assign = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({
      ...window.location,
      search: "?client_id=c1&sig=s1",
      href: "http://localhost/login?client_id=c1&sig=s1",
      assign,
    } as Location);
    renderAt("/login?client_id=c1&sig=s1");
    await waitFor(() => expect(passkeyButton()).not.toBeNull());
    signInWithPasskey.mockResolvedValueOnce({ url: "/oauth/consent?x=1" });
    fireEvent.click(passkeyButton() as HTMLElement);
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/oauth/consent?x=1"));
    expect(calls()[0]).toMatchObject({ autoFill: false, oauthQuery: "client_id=c1&sig=s1" });
  });
});

describe("Last used", () => {
  it("sits on the passkey button after a passkey sign-in", async () => {
    lastUsedCookie("passkey");
    webAuthn(false);
    server(true);
    renderAt("/login");
    await waitFor(() => expect(passkeyButton()).not.toBeNull());
    expect(within(passkeyButton() as HTMLElement).getByText("Last used")).toBeInTheDocument();
    expect(screen.getAllByText("Last used")).toHaveLength(1);
  });

  it("sits on the password form's submit after a password sign-in", async () => {
    lastUsedCookie("email");
    webAuthn(false);
    server(true);
    renderAt("/login");
    await waitFor(() => expect(passkeyButton()).not.toBeNull());
    const submit = screen.getByRole("button", { name: /^Sign in Last used$/ });
    expect(submit).toHaveAttribute("type", "submit");
    expect(screen.getAllByText("Last used")).toHaveLength(1);
  });
});
