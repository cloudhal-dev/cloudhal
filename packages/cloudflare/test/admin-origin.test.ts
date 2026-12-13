/**
 * #750: `CLOUDHAL_BASE_URL` pins the admin Worker's origin. With it, a request whose `Host` is
 * forged (here: its URL, which workerd builds from `Host`) still gets Better Auth's `baseURL`, the
 * OAuth issuer and mailed reset links at the pinned origin; without it, each request's own origin
 * is used, as before.
 */
import { D1Driver } from "@cloudhal/storage/d1";
import { createMiniflareD1, dropAllTables } from "@cloudhal/storage/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { adminOrigin, pinnedOrigin } from "../src/admin-origin.ts";
import { type AdminEnv, createAdminWorker } from "../src/admin-worker.ts";

const PIN = "https://studio.example.com";
const EVIL = "https://evil.example";
const SETUP = "s".repeat(32);
const OWNER = { name: "Owner", email: "owner@example.com", password: "correct horse battery" };

let d1: Awaited<ReturnType<typeof createMiniflareD1>>;
beforeAll(async () => {
  d1 = await createMiniflareD1();
});
afterAll(async () => {
  await d1.dispose();
});
beforeEach(async () => {
  await dropAllTables(new D1Driver(d1.db));
});

/** The Worker, its mail and a `fetch` that waits for what the request deferred. */
function deployment(extra: Partial<AdminEnv>) {
  const mails: { to: string; text: string }[] = [];
  const env = {
    DB: d1.db,
    BLOBS: {} as R2Bucket,
    BETTER_AUTH_SECRET: "x".repeat(32),
    MCP_STATE_KEY: "y".repeat(32),
    CLOUDHAL_SETUP_TOKEN: SETUP,
    CLOUDHAL_MAIL_FROM: "studio@example.com",
    EMAIL: {
      send: async (m: { to: string; text: string }) => {
        mails.push({ to: m.to, text: m.text });
        return { messageId: "m1" };
      },
    },
    ...extra,
  } as AdminEnv;
  const worker = createAdminWorker({ log: () => {} });
  const fetch = async (url: string, init: RequestInit = {}) => {
    const deferred: Promise<unknown>[] = [];
    const ctx = {
      waitUntil: (p: Promise<unknown>) => deferred.push(p),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;
    const res = await worker.fetch(new Request(url, init), env, ctx);
    await Promise.allSettled(deferred);
    return res;
  };
  const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  return { mails, fetch, post };
}

/** The owner signs up at `origin`; the reset request and the reads come in at the forged host. */
async function forgedHostRun(d: ReturnType<typeof deployment>, origin: string) {
  const signUp = await d.post(`${origin}/api/auth/sign-up/email`, OWNER, {
    origin,
    "x-cloudhal-setup-token": SETUP,
  });
  expect(signUp.status).toBe(200);
  const reset = await d.post(
    `${EVIL}/api/password-reset/request`,
    { email: OWNER.email },
    { origin: EVIL },
  );
  expect(reset.status).toBe(202);
  // over plain HTTP: the cookies' `Secure` and `__Secure-` follow Better Auth's baseURL
  const signIn = await d.post("http://evil.example/api/auth/sign-in/email", {
    email: OWNER.email,
    password: OWNER.password,
  });
  const metadata = await d.fetch(`${EVIL}/.well-known/oauth-protected-resource/mcp`);
  return {
    mail: d.mails.find((m) => m.to === OWNER.email)?.text ?? "",
    cookies: signIn.headers.getSetCookie().join("\n"),
    metadata: (await metadata.json()) as { resource?: string; authorization_servers?: string[] },
  };
}

describe("the admin Worker's origin (#750)", () => {
  it("with CLOUDHAL_BASE_URL, a forged Host gets reset links, baseURL and the issuer from the pin", async () => {
    const run = await forgedHostRun(deployment({ CLOUDHAL_BASE_URL: `${PIN}/` }), PIN);
    expect(run.mail).toContain(`${PIN}/reset-password`);
    expect(run.mail).not.toContain("evil.example");
    // Better Auth's baseURL is the pin, https: its cookies are `__Secure-` on a plain-HTTP request
    expect(run.cookies).toContain("__Secure-better-auth.session_token=");
    expect(run.metadata.resource).toBe(`${PIN}/mcp`);
    expect(run.metadata.authorization_servers).toEqual([`${PIN}/api/auth`]);
  });

  it("without it, each request's own origin is used, as before", async () => {
    const run = await forgedHostRun(deployment({}), EVIL);
    expect(run.mail).toContain(`${EVIL}/reset-password`);
    expect(run.cookies).toContain("better-auth.session_token=");
    expect(run.cookies).not.toContain("__Secure-");
    expect(run.metadata.resource).toBe(`${EVIL}/mcp`);
    expect(run.metadata.authorization_servers).toEqual([`${EVIL}/api/auth`]);
    const http = await deployment({}).fetch(
      "http://evil.example/.well-known/oauth-protected-resource/mcp",
    );
    // plain HTTP outside loopback: no authorization server, as before
    expect(http.status).toBe(404);
  });

  it("refuses a malformed pin instead of falling back to the request's host", async () => {
    for (const bad of [
      "studio.example.com",
      "ftp://studio.example.com",
      `${PIN}/studio`,
      `${PIN}/?a=1`,
    ])
      expect(() => pinnedOrigin({ CLOUDHAL_BASE_URL: bad }), bad).toThrow(/CLOUDHAL_BASE_URL/);
    expect(pinnedOrigin({ CLOUDHAL_BASE_URL: " " })).toBeUndefined();
    expect(pinnedOrigin({ CLOUDHAL_BASE_URL: "http://localhost:8787/" })).toBe(
      "http://localhost:8787",
    );
    const own = adminOrigin({ CLOUDHAL_BASE_URL: PIN }, new URL("http://cloudhal:8787/api"));
    expect(own).toMatchObject({
      origin: PIN,
      pinned: true,
      hosts: ["cloudhal", "studio.example.com"],
    });
    await expect(
      deployment({ CLOUDHAL_BASE_URL: `${PIN}/studio` }).fetch(`${PIN}/api/instance`),
    ).rejects.toThrow(/CLOUDHAL_BASE_URL/);
  });
});
