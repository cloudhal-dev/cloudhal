/**
 * #388 step 3: opt-in remembered accounts on the signed-out `/login`, and "Sign out and forget"
 * in the account menu.
 */
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UserMenu } from "../src/components/UserMenu.tsx";
import { safeRedirect } from "../src/lib/login-redirect.ts";
import {
  REMEMBERED_ACCOUNTS_KEY,
  readRememberedAccounts,
  rememberAccount,
} from "../src/lib/remembered-accounts.ts";
import { forgetSession } from "../src/lib/session-cache.ts";
import { LoginPage } from "../src/routes/LoginPage.tsx";
import { INSTANCE, wrap } from "./roles-fixtures.tsx";

/** Better Auth's client keeps the `fetch` it saw at import, so a forwarding one goes in first. */
const fetchStub = vi.hoisted(() => {
  const stub: { impl?: typeof fetch } = {};
  const real = globalThis.fetch;
  globalThis.fetch = ((...args: Parameters<typeof fetch>) =>
    (stub.impl ?? real)(...args)) as typeof fetch;
  return stub;
});

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  forgetSession();
  fetchStub.impl = undefined;
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const ADA = { id: "u1", name: "Ada Lovelace", email: "ada@example.test" };

/** Stubs `fetch` for the auth calls; sign-in succeeds only with `correct horse`. */
function server() {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = url.replace(/^https?:\/\/[^/]+/, "").split("?")[0];
    if (path === "/api/auth/sign-in/email") {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        email?: string;
        password?: string;
        oauth_query?: string;
      };
      if (body.password !== "correct horse") {
        return json(
          { code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" },
          401,
        );
      }
      if (body.oauth_query) return json({ redirect: true, url: "/oauth/consent?x=1" });
      return json({ redirect: false, token: "t1", user: { ...ADA, email: body.email } });
    }
    if (path === "/api/auth/get-session") {
      return json({ session: { id: "s1", userId: "u1" }, user: ADA });
    }
    if (path === "/api/auth/sign-out") return json({ success: true });
    if (path === "/api/me") {
      return json({ actor: { kind: "human", id: "user_u1", name: ADA.name }, role: "owner" });
    }
    if (path === "/api/instance") return json(INSTANCE);
    return json({ error: "not_found", message: path }, 404);
  });
  fetchStub.impl = fetch as unknown as typeof globalThis.fetch;
  return fetch;
}

function renderAt(href: string, page: () => ReactNode = LoginPage) {
  const root = createRootRoute();
  const login = createRoute({
    getParentRoute: () => root,
    path: "/login",
    validateSearch: (s: Record<string, unknown>) => ({ redirect: safeRedirect(s.redirect) }),
    component: page,
  });
  const menu = createRoute({ getParentRoute: () => root, path: "/menu", component: UserMenu });
  const site = createRoute({
    getParentRoute: () => root,
    path: "/sites/$siteId",
    component: () => <span>site</span>,
  });
  const sites = createRoute({
    getParentRoute: () => root,
    path: "/sites",
    component: () => <span>sites</span>,
  });
  const router = createRouter({
    routeTree: root.addChildren([login, menu, site, sites]),
    history: createMemoryHistory({ initialEntries: [href] }),
  });
  render(wrap(<RouterProvider router={router as never} />));
  return router;
}

async function fillAndSubmit(email: string | undefined, password: string) {
  if (email !== undefined) {
    fireEvent.change(await screen.findByLabelText("Email"), { target: { value: email } });
  }
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: password } });
  fireEvent.submit(screen.getByTestId("login-form"));
}

const rememberBox = () => screen.getByRole("checkbox", { name: /Remember this account/ });

describe("the remember choice", () => {
  it("is off by default, and an unticked sign-in stores nothing", async () => {
    server();
    renderAt("/login");
    await screen.findByLabelText("Email");
    expect(rememberBox()).not.toBeChecked();
    await fillAndSubmit("ada@example.test", "correct horse");
    expect(await screen.findByText("sites")).toBeInTheDocument();
    expect(localStorage.getItem(REMEMBERED_ACCOUNTS_KEY)).toBeNull();
  });

  it("remembers the email and the name from the response after a successful sign-in", async () => {
    server();
    renderAt("/login");
    await screen.findByLabelText("Email");
    fireEvent.click(screen.getByText("Remember this account on this device"));
    await waitFor(() => expect(rememberBox()).toBeChecked());
    // Ticking the box does not submit the form.
    expect(screen.queryByText("sites")).not.toBeInTheDocument();
    await fillAndSubmit("ada@example.test", "correct horse");
    expect(await screen.findByText("sites")).toBeInTheDocument();
    const [entry] = readRememberedAccounts();
    expect(entry).toMatchObject({ email: "ada@example.test", name: "Ada Lovelace" });
    expect(Object.keys(entry ?? {}).sort()).toEqual(["email", "lastUsedAt", "name"]);
  });

  it("stores nothing when sign-in fails, and keeps the generic error", async () => {
    server();
    renderAt("/login");
    await screen.findByLabelText("Email");
    fireEvent.click(screen.getByText("Remember this account on this device"));
    await waitFor(() => expect(rememberBox()).toBeChecked());
    await fillAndSubmit("ada@example.test", "wrong");
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong");
    expect(localStorage.getItem(REMEMBERED_ACCOUNTS_KEY)).toBeNull();
  });

  it("sign-up never remembers and shows no choice", async () => {
    server();
    renderAt("/login");
    fireEvent.click(await screen.findByRole("tab", { name: "Create account" }));
    await waitFor(() => expect(screen.getByLabelText("Name")).toBeInTheDocument());
    expect(screen.queryByRole("checkbox", { name: /Remember this account/ })).toBeNull();
  });
});

describe("the account chooser", () => {
  beforeEach(() => {
    rememberAccount({ email: "bob@example.test", name: "Bob" }, { now: Date.now() - 1000 });
    rememberAccount({ email: "ada@example.test", name: "Ada Lovelace" });
  });

  it("lists remembered accounts first, newest on top", async () => {
    server();
    renderAt("/login");
    const list = await screen.findByRole("list", { name: "Remembered accounts" });
    const rows = within(list).getAllByRole("button", { name: /^Continue as/ });
    expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual([
      "Continue as Ada Lovelace (ada@example.test)",
      "Continue as Bob (bob@example.test)",
    ]);
    expect(screen.queryByLabelText("Password")).toBeNull();
    expect(screen.getByText("Choose an account to continue.")).toBeInTheDocument();
  });

  it("picking one fills in the email and focuses the password", async () => {
    server();
    renderAt("/login");
    fireEvent.click(
      await screen.findByRole("button", { name: "Continue as Bob (bob@example.test)" }),
    );
    expect(await screen.findByLabelText("Email")).toHaveValue("bob@example.test");
    await waitFor(() => expect(screen.getByLabelText("Password")).toHaveFocus());
    // Already remembered: no box, and the sign-in refreshes the entry.
    expect(screen.queryByRole("checkbox", { name: /Remember this account/ })).toBeNull();
    const before = readRememberedAccounts()[1]?.lastUsedAt ?? 0;
    await fillAndSubmit(undefined, "correct horse");
    expect(await screen.findByText("sites")).toBeInTheDocument();
    const [first] = readRememberedAccounts();
    expect(first?.email).toBe("bob@example.test");
    expect(first?.lastUsedAt).toBeGreaterThan(before);
  });

  it("Forget removes only that account; the form shows once none are left", async () => {
    server();
    renderAt("/login");
    fireEvent.click(
      await screen.findByRole("button", { name: "Forget ada@example.test on this device" }),
    );
    expect(readRememberedAccounts().map((a) => a.email)).toEqual(["bob@example.test"]);
    expect(screen.queryByRole("button", { name: /Continue as Ada/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Forget bob@example.test on this device" }));
    expect(await screen.findByLabelText("Email")).toHaveValue("");
    expect(localStorage.getItem(REMEMBERED_ACCOUNTS_KEY)).toBeNull();
  });

  it("“Use another account” shows the empty form", async () => {
    server();
    renderAt("/login");
    fireEvent.click(await screen.findByRole("button", { name: "Use another account" }));
    expect(await screen.findByLabelText("Email")).toHaveValue("");
    expect(rememberBox()).not.toBeChecked();
  });

  it("is not shown in sign-up mode", async () => {
    server();
    renderAt("/login");
    await screen.findByRole("list", { name: "Remembered accounts" });
    fireEvent.click(screen.getByRole("tab", { name: "Create account" }));
    await waitFor(() => expect(screen.getByLabelText("Name")).toBeInTheDocument());
    expect(screen.queryByRole("list", { name: "Remembered accounts" })).toBeNull();
  });

  it("keeps ?redirect= through the chooser", async () => {
    server();
    const router = renderAt("/login?redirect=%2Fsites%2Fa");
    fireEvent.click(
      await screen.findByRole("button", { name: "Continue as Ada Lovelace (ada@example.test)" }),
    );
    await fillAndSubmit(undefined, "correct horse");
    expect(await screen.findByText("site")).toBeInTheDocument();
    expect(router.state.location.href).toBe("/sites/a");
  });

  it("keeps an RFC-0044 authorization request through the chooser", async () => {
    const fetch = server();
    window.history.replaceState(null, "", "/login?client_id=c1&sig=s1");
    const assign = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({
      ...window.location,
      search: "?client_id=c1&sig=s1",
      href: "http://localhost/login?client_id=c1&sig=s1",
      assign,
    } as Location);
    renderAt("/login?client_id=c1&sig=s1");
    fireEvent.click(
      await screen.findByRole("button", { name: "Continue as Ada Lovelace (ada@example.test)" }),
    );
    await fillAndSubmit(undefined, "correct horse");
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/oauth/consent?x=1"));
    const signIn = fetch.mock.calls.find(([u]) => String(u).includes("/sign-in/email"));
    expect(JSON.parse(String(signIn?.[1]?.body))).toMatchObject({
      email: "ada@example.test",
      oauth_query: "client_id=c1&sig=s1",
    });
    vi.restoreAllMocks();
    // The response had no user: the remembered name stays.
    expect(readRememberedAccounts()[0]).toMatchObject({
      email: "ada@example.test",
      name: "Ada Lovelace",
    });
  });
});

describe("Sign out and forget", () => {
  it("removes only the signed-in member's entry, then signs out", async () => {
    rememberAccount({ email: "bob@example.test", name: "Bob" });
    rememberAccount({ email: "ADA@example.test", name: "Ada Lovelace" });
    const fetch = server();
    const router = renderAt("/menu");
    fireEvent.click(await screen.findByTestId("user-menu"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Sign out and forget" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(readRememberedAccounts().map((a) => a.email)).toEqual(["bob@example.test"]);
    expect(fetch.mock.calls.some(([u]) => String(u).includes("/api/auth/sign-out"))).toBe(true);
  });

  it("plain Sign out keeps the entry", async () => {
    rememberAccount({ email: "ada@example.test", name: "Ada Lovelace" });
    server();
    const router = renderAt("/menu");
    fireEvent.click(await screen.findByTestId("user-menu"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(readRememberedAccounts().map((a) => a.email)).toEqual(["ada@example.test"]);
  });

  it("is not offered when this browser remembers no account", async () => {
    server();
    renderAt("/menu");
    fireEvent.click(await screen.findByTestId("user-menu"));
    await screen.findByRole("menuitem", { name: "Sign out" });
    expect(screen.queryByRole("menuitem", { name: "Sign out and forget" })).toBeNull();
  });
});
