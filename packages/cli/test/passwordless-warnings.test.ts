/** RFC-0060 P7 (#947) in the CLI: who warns about members without a password, and when. */
import { describe, expect, it } from "vitest";
import { nextStudioHost, passwordlessGuard } from "../src/commands/deploy/passwordless-guard.ts";
import { runChecks } from "../src/project-guide/doctor-checks.ts";
import type { DoctorContext } from "../src/project-guide/doctor-context.ts";
import {
  askPasswordless,
  type PasswordlessAnswer,
  passwordlessWarnings,
} from "../src/selfhost/passwordless.ts";
import type { SelfhostSettings } from "../src/selfhost/settings.ts";
import { warnPasswordless } from "../src/selfhost/start.ts";

const FINE: PasswordlessAnswer = {
  accounts: 2,
  lockedOut: 0,
  ownerAtRisk: false,
  rpId: "news-admin.acme.workers.dev",
};
const TOKEN = "operator-token";

function server(answer: PasswordlessAnswer | number) {
  const asked: { url: URL; auth: string | null }[] = [];
  const fake = (async (input: RequestInfo | URL, init?: RequestInit) => {
    asked.push({
      url: new URL(String(input)),
      auth: new Headers(init?.headers).get("authorization"),
    });
    if (typeof answer === "number") return new Response("no", { status: answer });
    return Response.json(answer);
  }) as typeof fetch;
  return { asked, fake };
}

describe("cloudhal deploy", () => {
  const guard = async (
    answer: PasswordlessAnswer | number,
    cfg: { domains?: { studio?: string }; mail?: { from: string } } = {},
    studioDomain?: string,
  ) => {
    const { asked, fake } = server(answer);
    const lines: string[] = [];
    const adminUrl = "https://news-admin.acme.workers.dev";
    await passwordlessGuard(
      {
        cfg: cfg as never,
        log: (l) => lines.push(l),
        options: { projectDir: "/nowhere", fetch: fake },
        previous: { name: "news", adminUrl, ...(studioDomain ? { studioDomain } : {}) },
      },
      { adminUrl, token: TOKEN },
    );
    return { asked, lines };
  };

  it("asks the running deployment about the host and mail it is about to have", async () => {
    const { asked, lines } = await guard(FINE, { domains: { studio: "CMS.example.com" } });
    expect(asked).toHaveLength(1);
    expect(asked[0]?.auth).toBe(`Bearer ${TOKEN}`);
    expect(asked[0]?.url.href).toBe(
      "https://news-admin.acme.workers.dev/api/admin/accounts/passwordless?rpId=cms.example.com&mail=0",
    );
    expect(lines).toEqual([]);
    expect((await guard(FINE, { mail: { from: "a@example.com" } })).asked[0]?.url.search).toBe(
      "?mail=1", // the host stays what it is, be it workers.dev or CLOUDHAL_BASE_URL
    );
  });

  it("asks about workers.dev when the custom Studio domain was taken away", async () => {
    const { asked } = await guard(FINE, {}, "cms.example.com");
    expect(asked[0]?.url.search).toBe("?rpId=news-admin.acme.workers.dev&mail=0");
    const previous = { adminUrl: "https://x.acme.workers.dev" };
    expect(nextStudioHost(undefined, previous)).toBeUndefined();
  });

  it("warns, never stops, and is quiet for a deployment too old to have any", async () => {
    const host = await guard({ ...FINE, lockedOut: 2 }, { domains: { studio: "cms.example.com" } });
    expect(host.lines).toHaveLength(1);
    expect(host.lines[0]).toMatch(
      /^WARNING: 2 members without a password cannot sign in after this deploy.*cms\.example\.com.*reset links/,
    );
    expect((await guard({ ...FINE, ownerAtRisk: true })).lines[0]).toMatch(/the Owner has no pass/);
    expect((await guard({ ...FINE, rpId: null })).lines[0]).toMatch(/passkeys are off/);
    expect((await guard(404)).lines).toEqual([]);
    expect((await guard(500)).lines[0]).toMatch(/could not ask.*500.*reset links first/);
  });
});

describe("the self-host start", () => {
  const start = async (answer: PasswordlessAnswer | number) => {
    const { asked, fake } = server(answer);
    const lines: string[] = [];
    await warnPasswordless({
      settings: { ports: { studio: 8787 } } as SelfhostSettings,
      deployToken: TOKEN,
      fetch: fake,
      log: (l) => lines.push(l),
    });
    return { asked, lines };
  };

  it("asks its own Studio and names the setting", async () => {
    const off = await start({ ...FINE, lockedOut: 2, rpId: null });
    expect(off.asked[0]?.url.href).toBe("http://127.0.0.1:8787/api/admin/accounts/passwordless");
    expect(off.lines[0]).toMatch(/^selfhost: WARNING: 2 members.*CLOUDHAL_PASSKEYS/);
    const moved = await start({ ...FINE, lockedOut: 1, rpId: "studio.example.com" });
    expect(moved.lines[0]).toMatch(/1 member without.*CLOUDHAL_BASE_URL's, studio\.example\.com/);
    expect((await start(FINE)).lines).toEqual([]);
    expect((await start(404)).lines).toEqual([]);
    expect((await start(503)).lines[0]).toMatch(/could not check.*503/);
  });
});

describe("cloudhal doctor", () => {
  const ctx = {
    projectDir: "/nowhere",
    cliVersion: "0.0.0",
    manifest: { state: "present" },
    starter: "blog",
    release: { version: null, from: "unknown" },
    best: undefined,
    behind: true,
    platform: [],
  } as unknown as DoctorContext;
  const finding = async (accounts: DoctorContext["accounts"]) =>
    (await runChecks({ ...ctx, ...(accounts ? { accounts } : {}) })).find(
      (f) => f.code === "passwordless_accounts",
    );

  it("offline, warns about the switch; with --remote, says how many it concerns", async () => {
    expect(await finding(undefined)).toBeUndefined();
    expect(await finding({ passkeysOff: false, deployment: undefined })).toBeUndefined();
    const offline = await finding({ passkeysOff: true, deployment: undefined });
    expect(offline).toMatchObject({ level: "warn", paths: [] });
    expect(offline?.message).toContain("cloudhal doctor --remote");
    // Before the switch: a note while everybody can sign in, a warning with it set.
    expect(await finding({ passkeysOff: false, deployment: FINE })).toMatchObject({
      level: "info",
      message: expect.stringContaining("2 member(s) sign in with passkeys only"),
    });
    const switched = await finding({ passkeysOff: true, deployment: FINE });
    expect(switched).toMatchObject({ level: "warn" });
    expect(switched?.message).toMatch(/^2 members without a password cannot sign in/);
    const none = { ...FINE, accounts: 0 };
    expect(await finding({ passkeysOff: true, deployment: none })).toBeUndefined();
  });
});

describe("askPasswordless", () => {
  it("refuses an answer that is not one", async () => {
    const odd = (async () => Response.json({ accounts: "2" })) as unknown as typeof fetch;
    const target = { adminUrl: "https://a.example", token: TOKEN, fetch: odd };
    await expect(askPasswordless(target)).rejects.toThrow(/not understood/);
    expect(passwordlessWarnings(FINE, "now")).toEqual([]);
  });
});
