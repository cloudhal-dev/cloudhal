/**
 * `cloudhal doctor`'s RFC-0056 §5 codes: `origin_trial_expired`, `origin_trial_unreadable` and
 * `origin_trial_origin`, read offline from the tokens in `cloudhal.json` (Chrome's wire format,
 * built here with a zero signature, which doctor never checks).
 */
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { doctor } from "../src/commands/doctor.ts";
import type { DoctorContext } from "../src/project-guide/doctor-context.ts";
import { originTrialChecks, tokenCovers } from "../src/project-guide/doctor-origin-trial.ts";
import { starterCopy } from "./fixtures/doctor-project.ts";
import { cleanup, tmp } from "./fixtures/release-deploy.ts";

afterEach(() => cleanup());

/** Version 3, 64 zero bytes, the payload length big-endian, the JSON payload; base64. */
function token(payload: Record<string, unknown>): string {
  const json = new TextEncoder().encode(JSON.stringify(payload));
  const bytes = new Uint8Array(69 + json.length);
  bytes[0] = 3;
  new DataView(bytes.buffer).setUint32(65, json.length, false);
  bytes.set(json, 69);
  return Buffer.from(bytes).toString("base64");
}

const NEXT_YEAR = Math.floor(Date.now() / 1000) + 365 * 86_400;
const live = (origin: string, extra: Record<string, unknown> = {}) =>
  token({ origin, feature: "WebMCP", expiry: NEXT_YEAR, ...extra });
const expired = (origin: string) => token({ origin, feature: "WebMCP", expiry: 1_700_000_000 });

async function project(config: unknown): Promise<DoctorContext> {
  const dir = tmp("doctor-ot-");
  await writeFile(path.join(dir, "cloudhal.json"), JSON.stringify(config));
  return { projectDir: dir } as DoctorContext;
}

async function run(config: unknown) {
  const ctx = await project(config);
  return {
    expired: await originTrialChecks.origin_trial_expired(ctx),
    unreadable: await originTrialChecks.origin_trial_unreadable(ctx),
    origin: await originTrialChecks.origin_trial_origin(ctx),
  };
}

describe("cloudhal doctor: origin-trial tokens (RFC-0056 §5)", () => {
  it("finds nothing without a token, with a good one, or without a readable cloudhal.json", async () => {
    const none = { expired: undefined, unreadable: undefined, origin: undefined };
    expect(await run({ siteId: "site_x" })).toEqual(none);
    expect(await run({ siteId: "site_x", agents: {} })).toEqual(none);
    expect(
      await run({
        siteId: "site_x",
        domains: { site: "www.example.com" },
        agents: { originTrialToken: live("https://www.example.com") },
      }),
    ).toEqual(none);
    expect(
      await run({ siteId: "site_x", agents: { originTrialToken: live("https://example.com") } }),
    ).toEqual(none); // a single token and no domain: nothing to compare with
    const ctx = { projectDir: tmp("doctor-ot-empty-") } as DoctorContext;
    expect(await originTrialChecks.origin_trial_expired(ctx)).toBeUndefined();
  });

  it("origin_trial_expired: names each expired token, its feature and day", async () => {
    const r = await run({
      siteId: "site_x",
      agents: {
        originTrialToken: {
          "a.example": expired("https://a.example"),
          "b.example": live("https://b.example"),
        },
      },
    });
    expect(r.expired?.paths).toEqual(["cloudhal.json"]);
    expect(r.expired?.message).toContain(
      'agents.originTrialToken["a.example"] (WebMCP, 2023-11-14)',
    );
    expect(r.expired?.message).not.toContain("b.example");
    expect(r.unreadable).toBeUndefined();
    expect(r.origin).toBeUndefined();
  });

  it("origin_trial_unreadable: a cut token or a wrong value is a warning, never a crash", async () => {
    const whole = live("https://a.example");
    const r = await run({
      siteId: "site_x",
      agents: { originTrialToken: { "a.example": whole.slice(0, 80), "b.example": 42 } },
    });
    expect(r.unreadable?.message).toContain("2 origin-trial token(s) cannot be read");
    expect(r.unreadable?.message).toContain('["a.example"]');
    expect(
      (await run({ siteId: "site_x", agents: { originTrialToken: "%%%" } })).unreadable,
    ).toBeDefined();
  });

  it("origin_trial_origin: a token for another host than its key or domains.site", async () => {
    const r = await run({
      siteId: "site_x",
      agents: {
        originTrialToken: {
          "a.example": live("https://other.example"),
          "www.b.example": live("https://b.example", { isSubdomain: true }),
        },
      },
    });
    expect(r.origin?.message).toContain('["a.example"] is for https://other.example');
    expect(r.origin?.message).not.toContain("b.example");
    const single = await run({
      siteId: "site_x",
      domains: { site: "www.example.com" },
      agents: { originTrialToken: live("https://example.com") },
    });
    expect(single.origin?.message).toContain("agents.originTrialToken is for https://example.com");
  });

  it("matches hosts exactly, or as subdomains only when the token says so", () => {
    const claims = { origin: "https://example.com:443", feature: "f", expiry: 1 };
    expect(tokenCovers({ ...claims, isSubdomain: false, isThirdParty: false }, "example.com")).toBe(
      true,
    );
    expect(
      tokenCovers({ ...claims, isSubdomain: false, isThirdParty: false }, "www.example.com"),
    ).toBe(false);
    expect(
      tokenCovers({ ...claims, isSubdomain: true, isThirdParty: false }, "www.example.com"),
    ).toBe(true);
    expect(
      tokenCovers({ ...claims, isSubdomain: true, isThirdParty: false }, "badexample.com"),
    ).toBe(false);
    expect(
      tokenCovers({ ...claims, origin: "nope", isSubdomain: false, isThirdParty: false }, "x"),
    ).toBe(false);
  });

  it("reports through `cloudhal doctor` as warnings", async () => {
    const dir = await starterCopy("doctor-ot-");
    await writeFile(
      path.join(dir, "cloudhal.json"),
      JSON.stringify({ siteId: "site_x", agents: { originTrialToken: expired("https://x.test") } }),
    );
    const r = await doctor({ projectDir: dir });
    expect(r.findings.find((f) => f.code === "origin_trial_expired")).toMatchObject({
      level: "warn",
      paths: ["cloudhal.json"],
    });
    expect(r.ok).toBe(true);
  });
});
