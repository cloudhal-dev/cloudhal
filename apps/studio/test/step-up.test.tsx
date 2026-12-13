/**
 * Confirm with passkey (RFC-0060 §8, #797): the confirmation itself (same person → the replaced
 * session is ended and the call may go again; another person → reload), the API client's retry
 * of a call refused for an old sign-in, and the banner's button.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FreshSignInBanner } from "../src/components/FreshSignInBanner.tsx";
import { I18nProvider } from "../src/i18n/index.tsx";
import { ApiRequestError, onFreshSignInRequired, request } from "../src/lib/api/http.ts";
import type { CurrentUser } from "../src/lib/auth.ts";
import { confirmWithPasskey, type StepUpDeps } from "../src/lib/step-up.ts";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => vi.fn(),
}));
const stepUp = vi.hoisted(() => ({ confirm: vi.fn() }));
vi.mock("../src/lib/step-up.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/lib/step-up.ts")>();
  return {
    ...real,
    confirmWithPasskey: (deps?: StepUpDeps) =>
      deps ? real.confirmWithPasskey(deps) : stepUp.confirm(),
  };
});

const who = (userId: string, sessionId: string): CurrentUser => ({
  user: { id: userId, name: "Ada", email: "ada@example.test", createdAt: "2026-12-01T00:00:00Z" },
  session: {
    id: sessionId,
    token: `t_${sessionId}`,
    createdAt: "2026-12-13T00:00:00Z",
    updatedAt: "2026-12-13T00:00:00Z",
    expiresAt: "2026-12-20T00:00:00Z",
  },
});

function deps(after: CurrentUser): StepUpDeps & Record<string, ReturnType<typeof vi.fn>> {
  return {
    current: vi.fn().mockResolvedValueOnce(who("u_ada", "s_old")).mockResolvedValueOnce(after),
    signIn: vi.fn().mockResolvedValue({}),
    confirm: vi.fn().mockResolvedValue({ revoked: true }),
    reload: vi.fn(),
  };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  stepUp.confirm.mockReset();
});

describe("confirmWithPasskey", () => {
  it("ends the replaced session when the same person confirmed", async () => {
    const d = deps(who("u_ada", "s_new"));
    expect(await confirmWithPasskey(d)).toBe("confirmed");
    expect(d.signIn).toHaveBeenCalledOnce();
    expect(d.confirm).toHaveBeenCalledWith("s_old");
    expect(d.reload).not.toHaveBeenCalled();
  });

  it("reloads, and ends nothing, when another person's passkey answered", async () => {
    const d = deps(who("u_bob", "s_bob"));
    expect(await confirmWithPasskey(d)).toBe("reloaded");
    expect(d.reload).toHaveBeenCalledOnce();
    expect(d.confirm).not.toHaveBeenCalled();
  });

  it("leaves everything as it was when the prompt is closed", async () => {
    const d = deps(who("u_ada", "s_new"));
    vi.mocked(d.signIn).mockRejectedValueOnce(
      new ApiRequestError(400, { error: "AUTH_CANCELLED", message: "" }),
    );
    await expect(confirmWithPasskey(d)).rejects.toThrow(ApiRequestError);
    expect(d.confirm).not.toHaveBeenCalled();
    expect(d.reload).not.toHaveBeenCalled();
  });
});

const FRESH = { error: "fresh_sign_in_required", message: "old sign-in" };
function replies(...bodies: { status: number; body: unknown }[]) {
  const fn = vi.fn(async () => {
    const r = bodies.shift() ?? { status: 500, body: {} };
    return new Response(JSON.stringify(r.body), {
      status: r.status,
      headers: { "content-type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("request after fresh_sign_in_required", () => {
  it("asks once and sends the refused call again once confirmed", async () => {
    const fn = replies({ status: 403, body: FRESH }, { status: 201, body: { id: "k1" } });
    const ask = vi.fn().mockResolvedValue(true);
    const off = onFreshSignInRequired(ask);
    try {
      const body = JSON.stringify({ name: "Bot" });
      expect(await request("/api/agent-keys", { method: "POST", body })).toEqual({ id: "k1" });
      expect(ask).toHaveBeenCalledOnce();
      expect(fn).toHaveBeenCalledTimes(2);
      expect((fn.mock.calls[1] as unknown[] | undefined)?.[1]).toMatchObject({
        method: "POST",
        body,
      });
    } finally {
      off();
    }
  });

  it("fails as before when the person closes the prompt, and never asks for the step-up itself", async () => {
    replies({ status: 403, body: FRESH }, { status: 403, body: FRESH });
    const ask = vi.fn().mockResolvedValue(false);
    const off = onFreshSignInRequired(ask);
    try {
      await expect(request("/api/invites", { method: "POST", body: "{}" })).rejects.toThrow(
        ApiRequestError,
      );
      await expect(request("/api/account/step-up", { method: "POST" })).rejects.toThrow(
        ApiRequestError,
      );
      expect(ask).toHaveBeenCalledOnce();
    } finally {
      off();
    }
  });
});

describe("FreshSignInBanner", () => {
  beforeEach(() => {
    vi.stubGlobal("PublicKeyCredential", function PublicKeyCredential() {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const body = url.startsWith("/api/instance")
          ? { signUp: "first-user", features: { passkeys: true } }
          : url.startsWith("/api/account/passkeys")
            ? {
                items: [{ id: "pk_1", name: "Laptop", lastUsedAt: null }],
                addedSinceLastSignIn: [],
              }
            : {};
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    );
  });

  function wrap(children: ReactNode) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return (
      <I18nProvider initialLocale="en">
        <QueryClientProvider client={qc}>{children}</QueryClientProvider>
      </I18nProvider>
    );
  }
  const banner = (onConfirmed: () => void) =>
    render(
      wrap(
        <FreshSignInBanner
          section="passkeys"
          title="Sign in again to continue"
          description="This needs a recent sign-in."
          action="Sign in again"
          onConfirmed={onConfirmed}
        />,
      ),
    );

  it("retries the refused action after the same person confirmed", async () => {
    stepUp.confirm.mockResolvedValue("confirmed");
    const onConfirmed = vi.fn();
    banner(onConfirmed);
    fireEvent.click(await screen.findByRole("button", { name: "Confirm with passkey" }));
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledOnce());
  });

  it("retries nothing when the page reloads for another person", async () => {
    stepUp.confirm.mockResolvedValue("reloaded");
    const onConfirmed = vi.fn();
    banner(onConfirmed);
    fireEvent.click(await screen.findByRole("button", { name: "Confirm with passkey" }));
    await waitFor(() => expect(stepUp.confirm).toHaveBeenCalledOnce());
    expect(onConfirmed).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Sign in again" })).toBeTruthy();
  });
});
