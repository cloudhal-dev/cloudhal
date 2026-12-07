/**
 * RFC-0056 §5: `cloudhal.json` `agents.originTrialToken`, checked when the config is read, written
 * on the site Worker as `CLOUDHAL_ORIGIN_TRIAL` and set for `cloudhal dev`/`build`'s own render.
 * §3: `agents.webmcp`, the default of sites without their own setting, as `CLOUDHAL_WEBMCP`.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { siteWorkerConfig } from "../src/cloudflare/config.ts";
import { readProjectConfig } from "../src/config.ts";
import { agentsVars, parseAgentsConfig, setAgentsEnv } from "../src/config-agents.ts";

const dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

async function configWith(extra: Record<string, unknown>): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "cloudhal-agents-"));
  dirs.push(dir);
  await writeFile(
    path.join(dir, "cloudhal.json"),
    JSON.stringify({ siteId: "site_abcdefgh", ...extra }),
  );
  return dir;
}

describe("cloudhal.json agents", () => {
  it("reads a token or a hostname map, and nothing when absent", async () => {
    expect((await readProjectConfig(await configWith({}))).agents).toBeUndefined();
    expect(
      (await readProjectConfig(await configWith({ agents: { originTrialToken: "QQ==" } }))).agents,
    ).toEqual({ originTrialToken: "QQ==" });
    const map = { "www.example.com": "QQ==", "example.org": "Qg==" };
    expect(parseAgentsConfig({ originTrialToken: map })).toEqual({ originTrialToken: map });
    expect(parseAgentsConfig({})).toEqual({});
  });

  it("refuses a value that is there but wrong, at config load", async () => {
    for (const [agents, message] of [
      ["on", /agents must be an object/],
      [{ originTrialToken: 1 }, /agents\.originTrialToken must be a token/],
      [{ originTrialToken: "" }, /must not be empty/],
      [{ originTrialToken: "A".repeat(6145) }, /at most 6144/],
      [{ originTrialToken: "a token" }, /base64/],
      [{ originTrialToken: { "https://x.test": "QQ==" } }, /not a lower-case hostname/],
    ] as const)
      await expect(readProjectConfig(await configWith({ agents }))).rejects.toThrow(message);
  });

  it("writes the site Worker's var only with a token", () => {
    const n = { name: "news", siteId: "site_abcdefgh" };
    expect(siteWorkerConfig(n).vars).not.toHaveProperty("CLOUDHAL_ORIGIN_TRIAL");
    expect(siteWorkerConfig({ ...n, agents: { originTrialToken: "QQ==" } }).vars).toMatchObject({
      CLOUDHAL_ORIGIN_TRIAL: "QQ==",
    });
    const map = { "www.example.com": "QQ==" };
    expect(agentsVars({ originTrialToken: map })).toEqual({
      CLOUDHAL_ORIGIN_TRIAL: JSON.stringify(map),
    });
  });

  it("sets dev's and build's var from the config, and clears one the config does not hold", () => {
    const env: Record<string, string | undefined> = {
      CLOUDHAL_ORIGIN_TRIAL: "stale",
      CLOUDHAL_WEBMCP: "on",
    };
    setAgentsEnv({ originTrialToken: "QQ==" }, env);
    expect(env.CLOUDHAL_ORIGIN_TRIAL).toBe("QQ==");
    expect(env).not.toHaveProperty("CLOUDHAL_WEBMCP");
    setAgentsEnv({ webmcp: false }, env);
    expect(env).toEqual({ CLOUDHAL_WEBMCP: "off" });
    setAgentsEnv(undefined, env);
    expect(env).toEqual({});
  });

  it("reads webmcp as a boolean and writes it as CLOUDHAL_WEBMCP (RFC-0056 §3)", async () => {
    expect(
      (await readProjectConfig(await configWith({ agents: { webmcp: true } }))).agents,
    ).toEqual({ webmcp: true });
    expect(parseAgentsConfig({ webmcp: false, originTrialToken: "QQ==" })).toEqual({
      webmcp: false,
      originTrialToken: "QQ==",
    });
    await expect(
      readProjectConfig(await configWith({ agents: { webmcp: "yes" } })),
    ).rejects.toThrow(/agents\.webmcp must be true or false/);
    const n = { name: "news", siteId: "site_abcdefgh" };
    expect(siteWorkerConfig(n).vars).not.toHaveProperty("CLOUDHAL_WEBMCP");
    expect(siteWorkerConfig({ ...n, agents: { webmcp: true } }).vars).toMatchObject({
      CLOUDHAL_WEBMCP: "on",
    });
    expect(agentsVars({ webmcp: false })).toEqual({ CLOUDHAL_WEBMCP: "off" });
  });
});
