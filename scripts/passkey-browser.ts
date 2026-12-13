/**
 * RFC-0060 phase 3's browser test (#796), CI only: a passkey signs in to Studio by autofill.
 *
 * 1. Starts `cloudhal studio` from this checkout on a fresh project (`cloudhal init`), on
 *    loopback, where passkeys use the RP ID `localhost` (RFC-0060 §6). Studio must be built
 *    (`apps/studio/dist`); the CI job builds it first.
 * 2. Opens the runner's Chrome over the DevTools protocol (`scripts/a11y-patterns/browser.ts`)
 *    with a virtual authenticator: CTAP2, internal, resident keys and user verification, the user
 *    verified and present.
 * 3. Creates the owner with the setup token, registers a passkey through the plugin's endpoints
 *    (the browser's own `navigator.credentials.create`), and signs out.
 * 4. Opens `/login` and touches nothing: Studio starts conditional mediation (autofill), the
 *    virtual authenticator answers with the passkey, and Studio signs in and leaves `/login`. The
 *    session, the passkey's `lastUsedAt` and the "last used" cookie (`passkey`) are then checked.
 *
 * `.github/workflows/ci.yml` (job `passkey-chrome`) runs it; like `scripts/a11y-patterns.ts` it
 * refuses to start outside GitHub Actions, so it never launches Chrome or a server on a
 * developer's machine.
 *
 *   node scripts/passkey-browser.ts
 */
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { appendFileSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (process.env.GITHUB_ACTIONS !== "true") {
  console.error(
    "passkey-browser runs in CI only (.github/workflows/ci.yml, job passkey-chrome), never locally",
  );
  process.exit(2);
}

const { launchBrowser } = await import("./a11y-patterns/browser.ts");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BIN = path.join(root, "packages/cli/bin/cloudhal.ts");
const PORT = 18_000 + Math.floor(Math.random() * 2000);
const ORIGIN = `http://localhost:${PORT}`;
const SETUP_TOKEN = `passkey-ci-${crypto.randomUUID()}`;
const EMAIL = "owner@example.test";
// A throwaway account in a throwaway project, created and deleted by this run.
const PASSWORD = `pw-${crypto.randomUUID()}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Runs before a page's own scripts (`Page.addScriptToEvaluateOnNewDocument`): sets
 * `window.__chWebauthnField` to the path the first `autocomplete="username webauthn"` field
 * appeared on, and keeps it across Studio's client-side navigations (#822).
 */
const FIELD_RECORDER = `(() => {
  const seen = () => {
    if (window.__chWebauthnField) return true;
    if (!document.querySelector('input[autocomplete="username webauthn"]')) return false;
    window.__chWebauthnField = location.pathname;
    return true;
  };
  const observer = new MutationObserver(() => { if (seen()) observer.disconnect(); });
  observer.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["autocomplete"] });
})();`;

/** Polls `check` until it returns a value, or fails after `ms` with `what`. */
async function until<T>(what: string, ms: number, check: () => Promise<T | undefined>): Promise<T> {
  const end = Date.now() + ms;
  let last: unknown;
  while (Date.now() < end) {
    try {
      const v = await check();
      if (v !== undefined) return v;
    } catch (e) {
      last = e;
    }
    await sleep(250);
  }
  throw new Error(`${what} (after ${ms / 1000} s)${last ? `: ${String(last)}` : ""}`);
}

/** A fresh project and `cloudhal studio` serving it on loopback. */
async function startStudio(dir: string): Promise<ChildProcess> {
  const project = path.join(dir, "site");
  const init = spawnSync(process.execPath, [BIN, "init", project, "--name", "Passkey CI"], {
    cwd: root,
    stdio: "inherit",
  });
  if (init.status !== 0) throw new Error("cloudhal init failed");
  // The theme's packages, as the CLI's end-to-end test borrows them.
  symlinkSync(
    path.join(root, "starters/blog/node_modules"),
    path.join(project, "node_modules"),
    "dir",
  );
  const child = spawn(process.execPath, [BIN, "studio", "--port", String(PORT)], {
    cwd: project,
    env: { ...process.env, CLOUDHAL_SETUP_TOKEN: SETUP_TOKEN },
    stdio: ["ignore", "inherit", "inherit"],
  });
  await until("cloudhal studio did not answer /api/health", 120_000, async () => {
    if (child.exitCode !== null) throw new Error(`cloudhal studio exited (${child.exitCode})`);
    const res = await fetch(`${ORIGIN}/api/health`).catch(() => undefined);
    return res?.ok ? true : undefined;
  });
  // Signed out: `/api/instance` is members-only; the login page asks the public options too.
  const options = (await (await fetch(`${ORIGIN}/api/sign-in-options`)).json()) as {
    passkeys?: boolean;
  };
  if (options.passkeys !== true)
    throw new Error("cloudhal studio on loopback does not offer passkeys (/api/sign-in-options)");
  return child;
}

type Evaluated = {
  result?: { value?: unknown };
  exceptionDetails?: { exception?: { description?: string }; text?: string };
};

async function run(): Promise<string[]> {
  const steps: string[] = [];
  const dir = mkdtempSync(path.join(tmpdir(), "cloudhal-passkey-"));
  let studio: ChildProcess | undefined;
  let browser: Awaited<ReturnType<typeof launchBrowser>> | undefined;
  try {
    studio = await startStudio(dir);
    steps.push(`cloudhal studio on ${ORIGIN}, passkeys offered`);
    browser = await launchBrowser();
    const { cdp } = browser;
    const { targetId } = await cdp.send<{ targetId: string }>("Target.createTarget", {
      url: "about:blank",
      browserContextId: browser.contextId,
    });
    const { sessionId } = await cdp.send<{ sessionId: string }>("Target.attachToTarget", {
      targetId,
      flatten: true,
    });
    const s = <T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}) =>
      cdp.send<T>(method, params, sessionId);
    await s("Page.enable");
    await s("Emulation.setFocusEmulationEnabled", { enabled: true });
    // No browser UI: the virtual authenticator answers requests, conditional ones included.
    await s("WebAuthn.enable", { enableUI: false });
    const { authenticatorId } = await s<{ authenticatorId: string }>(
      "WebAuthn.addVirtualAuthenticator",
      {
        options: {
          protocol: "ctap2",
          transport: "internal",
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
          automaticPresenceSimulation: true,
        },
      },
    );
    const evaluate = async <T>(expression: string): Promise<T> => {
      const r = await s<Evaluated>("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (r.exceptionDetails)
        throw new Error(
          r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? "script failed",
        );
      return r.result?.value as T;
    };
    const open = async (url: string) => {
      const loaded = cdp.waitFor("Page.loadEventFired", sessionId, 30_000);
      const nav = await s<{ errorText?: string }>("Page.navigate", { url });
      if (nav.errorText) throw new Error(`could not open ${url}: ${nav.errorText}`);
      await loaded;
    };

    // 3. The owner, a passkey, then signed out. On a page without Studio: `/login`'s own autofill
    // asks for an authentication challenge, which would replace this registration's challenge
    // cookie (one `better-auth-passkey` cookie per browser) and fail it with CHALLENGE_NOT_FOUND.
    await open(`${ORIGIN}/api/health`);
    const signUp = await evaluate<number>(`fetch("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json", "x-cloudhal-setup-token": ${JSON.stringify(SETUP_TOKEN)} },
      body: JSON.stringify({ name: "Owner", email: ${JSON.stringify(EMAIL)}, password: ${JSON.stringify(PASSWORD)} }),
    }).then((r) => r.status)`);
    if (signUp !== 200) throw new Error(`sign-up answered ${signUp}`);
    steps.push("owner created with the setup token");
    const registered = await evaluate<{ status: number; body: string }>(`(async () => {
      const options = await (await fetch("/api/auth/passkey/generate-register-options")).json();
      const credential = await navigator.credentials.create({
        publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options),
      });
      const res = await fetch("/api/auth/passkey/verify-registration", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ response: credential.toJSON(), name: "CI virtual authenticator" }),
      });
      return { status: res.status, body: await res.text() };
    })()`);
    if (registered.status !== 200)
      throw new Error(`registration answered ${registered.status}: ${registered.body}`);
    const { credentials } = await s<{ credentials: { isResidentCredential: boolean }[] }>(
      "WebAuthn.getCredentials",
      { authenticatorId },
    );
    if (credentials.length !== 1 || !credentials[0]?.isResidentCredential)
      throw new Error("the virtual authenticator holds no discoverable passkey");
    steps.push("passkey registered (discoverable, user verified)");
    const signedOut = await evaluate<number>(`fetch("/api/auth/sign-out", {
      method: "POST", headers: { "content-type": "application/json" }, body: "{}",
    }).then((r) => r.status)`);
    if (signedOut !== 200) throw new Error(`sign-out answered ${signedOut}`);
    // The cookie a password sign-up left; the passkey sign-in must replace it.
    await s("Network.enable");
    await s("Network.deleteCookies", { name: "better-auth.last_used_login_method", url: ORIGIN });
    steps.push("signed out");

    // 4. `/login`, untouched: autofill signs in. The virtual authenticator answers at once, so
    // Studio can sign in and leave `/login` (a client-side navigation) before a poll sees the
    // field (#822): an observer installed before the page's scripts records it as it appears.
    await s("Page.addScriptToEvaluateOnNewDocument", { source: FIELD_RECORDER });
    await open(`${ORIGIN}/login`);
    const where = () =>
      evaluate<string>(`location.pathname`).catch((e: unknown) => `unknown (${String(e)})`);
    const field = await until("the email field never offered passkeys", 30_000, () =>
      evaluate<string | null>(`window.__chWebauthnField ?? null`).then((v) => v ?? undefined),
    ).catch(async (e: unknown) => {
      throw new Error(`${(e as Error).message}; the page is at ${await where()}`);
    });
    steps.push(`email field autocomplete="username webauthn" (seen on ${field})`);
    const left = await until("autofill did not sign in", 30_000, async () => {
      const path = await where();
      return path === "/login" ? undefined : path;
    });
    steps.push(`signed in by autofill, now at ${left}`);
    const session = await evaluate<{ user?: { email?: string } } | null>(
      `fetch("/api/auth/get-session").then((r) => r.json())`,
    );
    if (session?.user?.email !== EMAIL) throw new Error("no session for the owner after autofill");
    const passkeys = await evaluate<{ items: { lastUsedAt: string | null }[] }>(
      `fetch("/api/account/passkeys").then((r) => r.json())`,
    );
    if (!passkeys.items[0]?.lastUsedAt) throw new Error("the passkey's lastUsedAt was not set");
    const lastUsed = await evaluate<string>(
      `document.cookie.split("; ").find((c) => c.startsWith("better-auth.last_used_login_method=")) ?? ""`,
    );
    if (lastUsed !== "better-auth.last_used_login_method=passkey")
      throw new Error(`the last-used cookie is "${lastUsed}", not passkey`);
    steps.push("session, lastUsedAt and the last-used cookie (passkey) checked");
    return steps;
  } catch (e) {
    throw Object.assign(e instanceof Error ? e : new Error(String(e)), { steps });
  } finally {
    await browser?.close().catch(() => {});
    if (studio && studio.exitCode === null) {
      studio.kill();
      await sleep(500);
      if (studio.exitCode === null) studio.kill("SIGKILL");
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

let ok = true;
let lines: string[];
try {
  lines = await run();
} catch (e) {
  ok = false;
  lines = [...((e as { steps?: string[] }).steps ?? []), `**failed:** ${(e as Error).message}`];
  console.log(`::error title=passkey browser test::${(e as Error).message}`);
}
const summary = `### Passkey sign-in by autofill (RFC-0060 phase 3)\n\n${lines.map((l) => `- ${l}`).join("\n")}\n`;
console.log(`\n${summary}`);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
process.exit(ok ? 0 : 1);
