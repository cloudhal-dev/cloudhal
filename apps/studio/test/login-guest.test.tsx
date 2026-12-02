/**
 * #388: `/login` is a guest page (a signed-in member goes on), and a signed-out member's deep link
 * survives sign-in (`?redirect=`).
 */
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { authClient } from "../src/lib/auth.ts";
import { safeRedirect } from "../src/lib/login-redirect.ts";
import { forgetSession } from "../src/lib/session-cache.ts";
import { createStudioRouter } from "../src/router.tsx";
import { LoginPage } from "../src/routes/LoginPage.tsx";
import { INSTANCE, wrap } from "./roles-fixtures.tsx";

/**
 * Better Auth's client keeps the `fetch` it saw when `lib/auth.ts` loaded, so `vi.stubGlobal`
 * would come too late: a forwarding `fetch` is in place before the imports run.
 */
const fetchStub = vi.hoisted(() => {
  const stub: { impl?: typeof fetch } = {};
  const real = globalThis.fetch;
  globalThis.fetch = ((...args: Parameters<typeof fetch>) =>
    (stub.impl ?? real)(...args)) as typeof fetch;
  return stub;
});

afterEach(() => {
  cleanup();
  forgetSession();
  fetchStub.impl = undefined;
  window.history.replaceState(null, "", "/");
});

const SESSION = {
  session: { id: "s1", token: "t1", userId: "u1", expiresAt: "2999-01-01T00:00:00.000Z" },
  user: { id: "u1", name: "Ada", email: "ada@example.test" },
};

/** Stubs `fetch` for the auth calls the guards and the login form make. */
function server(opts: { signedIn: boolean; playground?: boolean }) {
  const state = { signedIn: opts.signedIn };
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = url.replace(/^https?:\/\/[^/]+/, "").split("?")[0];
    const method = (
      init?.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();
    if (path === "/api/auth/get-session") {
      if (opts.playground) return json({ message: "forbidden" }, 403);
      return json(state.signedIn ? SESSION : null);
    }
    if (path === "/api/auth/sign-out" && method === "POST") {
      state.signedIn = false;
      return json({ success: true });
    }
    if (path === "/api/auth/sign-in/email" && method === "POST") {
      state.signedIn = true;
      return json({ redirect: false, token: "t1", user: SESSION.user });
    }
    if (path === "/api/instance") {
      const features = opts.playground
        ? { ...INSTANCE.features, playground: { expiresAt: "2999-01-01T00:00:00.000Z" } }
        : INSTANCE.features;
      return json({ ...INSTANCE, features });
    }
    return json({ error: "not_found", message: path }, 404);
  });
  fetchStub.impl = fetch as unknown as typeof globalThis.fetch;
  const sessionChecks = () =>
    fetch.mock.calls.filter(([u]) => String(u).includes("/api/auth/get-session")).length;
  return { fetch, sessionChecks };
}

/** Runs a route's `beforeLoad` as the router would for `href`; the redirect it throws, if any. */
async function beforeLoad(routeId: string, href: string) {
  const router = createStudioRouter(undefined as never);
  const route = router.routesById[routeId as keyof typeof router.routesById];
  const url = new URL(href, "http://studio.test");
  const location = router.parseLocation({
    pathname: url.pathname,
    search: url.search,
    hash: url.hash,
    href,
    state: {} as never,
  });
  try {
    await route.options.beforeLoad?.({ location, params: {}, search: location.search } as never);
    return undefined;
  } catch (thrown) {
    return (thrown as { options?: Record<string, unknown> }).options ?? thrown;
  }
}

describe("guest pages with a session (#388)", () => {
  it("/login goes to /sites", async () => {
    server({ signedIn: true });
    expect(await beforeLoad("/login", "/login")).toMatchObject({ href: "/sites", replace: true });
  });

  it("/login?redirect=/sites/a goes to /sites/a", async () => {
    server({ signedIn: true });
    expect(await beforeLoad("/login", "/login?redirect=%2Fsites%2Fa")).toMatchObject({
      href: "/sites/a",
    });
  });

  it("an unsafe redirect goes to /sites instead", async () => {
    server({ signedIn: true });
    expect(await beforeLoad("/login", "/login?redirect=%2F%2Fevil.example")).toMatchObject({
      href: "/sites",
    });
  });

  it("an RFC-0044 authorization request stays, without asking for the session", async () => {
    const { sessionChecks } = server({ signedIn: true });
    expect(await beforeLoad("/login", "/login?client_id=x&sig=y")).toBeUndefined();
    expect(sessionChecks()).toBe(0);
  });

  it("/forgot-password and /reset-password go on too; /invite does not check", async () => {
    server({ signedIn: true });
    expect(await beforeLoad("/forgot-password", "/forgot-password")).toMatchObject({
      href: "/sites",
    });
    expect(await beforeLoad("/reset-password", "/reset-password")).toMatchObject({
      href: "/sites",
    });
    const router = createStudioRouter(undefined as never);
    expect(router.routesById["/invite"].options.beforeLoad).toBeUndefined();
  });

  it("a cached session costs no request", async () => {
    const { sessionChecks } = server({ signedIn: true });
    await beforeLoad("/login", "/login");
    await beforeLoad("/login", "/login");
    expect(sessionChecks()).toBe(1);
  });
});

describe("guest pages without a session", () => {
  it("/login shows the form", async () => {
    server({ signedIn: false });
    expect(await beforeLoad("/login", "/login?redirect=%2Fsites%2Fa")).toBeUndefined();
  });

  it("a playground, which has no sign-in, goes to /sites", async () => {
    server({ signedIn: false, playground: true });
    expect(await beforeLoad("/login", "/login")).toMatchObject({ to: "/sites" });
  });

  it("sign-out forgets the cached session, so /login then shows the form", async () => {
    const { sessionChecks } = server({ signedIn: true });
    expect(await beforeLoad("/login", "/login")).toMatchObject({ href: "/sites" });
    await authClient.signOut();
    expect(await beforeLoad("/login", "/login")).toBeUndefined();
    expect(sessionChecks()).toBe(2);
  });
});

describe("a signed-out deep link", () => {
  it("redirects to /login?redirect=<path>", async () => {
    server({ signedIn: false });
    const target = "/sites/a/collections/posts/e1?tab=x#top";
    expect(await beforeLoad("/sites/$siteId", target)).toMatchObject({
      to: "/login",
      search: { redirect: target },
    });
  });

  it("through the router: the URL keeps the target, and the login route validates it", async () => {
    server({ signedIn: false });
    const router = createStudioRouter(undefined as never);
    router.update({
      ...router.options,
      history: createMemoryHistory({ initialEntries: ["/sites/a/pages"] }),
    });
    await router.load();
    expect(router.state.location.pathname).toBe("/login");
    expect(safeRedirect(router.state.location.search.redirect)).toBe("/sites/a/pages");
    const validate = router.routesById["/login"].options.validateSearch as (
      s: Record<string, unknown>,
    ) => { redirect?: string };
    expect(validate({ redirect: "/sites/a" })).toEqual({ redirect: "/sites/a" });
    expect(validate({ redirect: "https://evil.example" }).redirect).toBeUndefined();
  });
});

describe("LoginPage after sign-in", () => {
  function renderLogin(href: string) {
    const root = createRootRoute();
    const login = createRoute({
      getParentRoute: () => root,
      path: "/login",
      validateSearch: (s: Record<string, unknown>) => ({ redirect: safeRedirect(s.redirect) }),
      component: LoginPage,
    });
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
      routeTree: root.addChildren([login, site, sites]),
      history: createMemoryHistory({ initialEntries: [href] }),
    });
    render(wrap(<RouterProvider router={router as never} />));
    return router;
  }

  async function signIn() {
    fireEvent.change(await screen.findByLabelText("Email"), {
      target: { value: "ada@example.test" },
    });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct horse" } });
    fireEvent.submit(screen.getByTestId("login-form"));
  }

  it("goes to the validated redirect", async () => {
    server({ signedIn: false });
    const router = renderLogin("/login?redirect=%2Fsites%2Fa");
    await signIn();
    expect(await screen.findByText("site")).toBeInTheDocument();
    expect(router.state.location.href).toBe("/sites/a");
  });

  it("goes to /sites when the redirect is unsafe or missing", async () => {
    server({ signedIn: false });
    const router = renderLogin("/login?redirect=%2F%2Fevil.example");
    await signIn();
    expect(await screen.findByText("sites")).toBeInTheDocument();
    expect(router.state.location.href).toBe("/sites");
  });

  it("names the email field `username` for sign-in and `email` for a new account", async () => {
    server({ signedIn: false });
    renderLogin("/login");
    expect((await screen.findByLabelText("Email")).getAttribute("autocomplete")).toBe("username");
    expect(screen.getByLabelText("Password").getAttribute("autocomplete")).toBe("current-password");
    fireEvent.click(screen.getByRole("tab", { name: "Create account" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Email").getAttribute("autocomplete")).toBe("email"),
    );
    expect(screen.getByLabelText("Password").getAttribute("autocomplete")).toBe("new-password");
  });
});
