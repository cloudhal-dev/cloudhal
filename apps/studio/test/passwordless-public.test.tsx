/**
 * RFC-0060 P4 and P6 (#948): the pages a stranger can open say the same about every account. Each
 * is drawn for an account with a password and for one without, once with the answers the server
 * gives and once with an answer that says which it is (a bug there must not reach the page), and
 * the HTML must be the same, word for word.
 */
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { safeRedirect } from "../src/lib/login-redirect.ts";
import { forgetHashToken, INVITE_TOKEN_PREFIX } from "../src/lib/roles.ts";
import { forgetSession } from "../src/lib/session-cache.ts";
import { ForgotPasswordPage } from "../src/routes/ForgotPasswordPage.tsx";
import { InvitePage } from "../src/routes/InvitePage.tsx";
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
vi.mock("../src/lib/passkey-client.ts", () => ({
  signInWithPasskey: () => new Promise(() => {}),
}));

const TOKEN = "chinv_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcde";
const ANSWERS: Record<string, [number, object]> = {
  "/api/auth/sign-in/email": [
    401,
    { code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" },
  ],
  "/api/password-reset/request": [200, { ok: true }],
  "/api/invites/accept": [403, { error: "wrong_password", message: "not correct" }],
  "/api/invites/inspect": [
    200,
    {
      email: "ada@example.com",
      role: "author",
      inviterName: "Halil",
      deploymentName: "Studio",
      expiresAt: "2099-10-15T10:00:00Z",
      account: "existing",
    },
  ],
};

/** `leak`: what a careless server would add about the account. */
function server(passkeys: boolean, leak: object) {
  fetchStub.impl = (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = url.replace(/^https?:\/\/[^/]+/, "").split("?")[0] as string;
    const [status, body] =
      path === "/api/sign-in-options"
        ? [200, { passkeys, passwordReset: ["email"] }]
        : (ANSWERS[path] ?? [404, { error: "not_found", message: path }]);
    return new Response(JSON.stringify({ ...body, ...leak }), {
      status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
}

function mount(component: () => React.JSX.Element, href: string) {
  const root = createRootRoute();
  const page = createRoute({
    getParentRoute: () => root,
    path: "$",
    validateSearch: (s: Record<string, unknown>) => ({ redirect: safeRedirect(s.redirect) }),
    component,
  });
  const router = createRouter({
    routeTree: root.addChildren([page]),
    history: createMemoryHistory({ initialEntries: [href] }),
  });
  render(wrap(<RouterProvider router={router as never} />));
}

/** The page's HTML with React's and Base UI's counted ids numbered from the start. */
function html(): string {
  const seen = new Map<string, string>();
  return document.body.innerHTML.replace(/(?:base-ui-)?[_:«]r_?[0-9a-z]+[_:»]/g, (id) => {
    if (!seen.has(id)) seen.set(id, `id${seen.size}`);
    return seen.get(id) as string;
  });
}

const type = async (label: string, value: string) =>
  fireEvent.change(await screen.findByLabelText(label), { target: { value } });

async function failedSignIn(href: string) {
  mount(LoginPage, href);
  await type("Email", "ada@example.com");
  await type("Password", "not the password");
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  await screen.findByText(/Wrong email or password\./);
}
const PAGES: Record<string, () => Promise<unknown>> = {
  "/login": () => failedSignIn("/login"),
  "/login, on the way to an OAuth client": () =>
    failedSignIn("/login?client_id=c1&response_type=code&scope=openid&sig=s"),
  "/invite": async () => {
    window.history.replaceState(null, "", `/invite#${TOKEN}`);
    mount(InvitePage, "/invite");
    expect(
      await screen.findByText(/If you no longer have a password, choose a new one\./),
    ).toBeInTheDocument();
    await type("Password", "not the password");
    fireEvent.click(screen.getByRole("button", { name: "Accept invite" }));
    await screen.findByText(/That password doesn't work for this account\./);
  },
  "/forgot-password": async () => {
    mount(ForgotPasswordPage, "/forgot-password");
    await type("Email", "ada@example.com");
    fireEvent.click(screen.getByRole("button", { name: "Email me a link" }));
    await screen.findByText(/If ada@example.com belongs to an account here/);
  },
};

function clear() {
  cleanup();
  forgetSession();
  forgetHashToken(INVITE_TOKEN_PREFIX);
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
}
beforeEach(() => vi.stubGlobal("PublicKeyCredential", function PublicKeyCredential() {}));
afterEach(() => {
  clear();
  fetchStub.impl = undefined;
  vi.unstubAllGlobals();
});

describe.each([true, false])("public pages, passkeys %s", { timeout: 60_000 }, (passkeys) => {
  it.each(Object.keys(PAGES))("%s is the same with and without a password", async (name) => {
    const pages: string[] = [];
    for (const leak of [
      {},
      { password: true },
      { password: false, passwordless: true, lockedOut: true },
    ]) {
      server(passkeys, leak);
      await PAGES[name]?.();
      await waitFor(() => expect(document.querySelector("[aria-busy=true]")).toBeNull());
      pages.push(html());
      clear();
    }
    expect(pages[0]?.length).toBeGreaterThan(500);
    expect(pages[1]).toBe(pages[0]);
    expect(pages[2]).toBe(pages[0]);
  });
});

it("points everyone to a passkey where Studio offers them, and nobody where it doesn't", async () => {
  server(true, {});
  await failedSignIn("/login");
  expect(document.body).toHaveTextContent("If you use a passkey, sign in with it.");
  clear();
  server(false, {});
  await failedSignIn("/login");
  expect(document.body).not.toHaveTextContent("If you use a passkey");
});
