/**
 * RFC-0059 3a-C (#767): self-host's check of `CLOUDHAL_GC` repeats `@cloudhal/core-ts`'s grammar
 * (the image's entrypoint imports only Node and its own folder); pinned to it here.
 */
import { GC_PHASE_MODES, GC_PHASES, parseGcModes } from "@cloudhal/core-ts";
import { describe, expect, it } from "vitest";
import { GC_VAR_MODES, GC_VAR_PHASES, gcVarProblem } from "../src/selfhost/gc-vars.ts";
import { secretsEnv } from "../src/selfhost/secrets.ts";
import { readSettings } from "../src/selfhost/settings.ts";

const accepts = (raw: string) => {
  try {
    parseGcModes(raw);
    return true;
  } catch {
    return false;
  }
};

describe("self-host CLOUDHAL_GC", () => {
  it("knows the same phases and modes as core-ts", () => {
    expect(GC_VAR_PHASES).toEqual([...GC_PHASES]);
    expect(GC_VAR_MODES).toEqual([...GC_PHASE_MODES]);
  });

  it("accepts and refuses what parseGcModes does", () => {
    const cases = [
      "",
      "on",
      "report",
      "off",
      "packs:on,bodies:report",
      " Report , packs : ON ",
      "yes",
      "bodys:on",
      "bodies:maybe",
      "packs:",
      ":on",
      "x".repeat(201),
    ];
    for (const raw of cases) expect(gcVarProblem(raw) === undefined).toBe(accepts(raw));
  });

  it("stops the start with the reason, and passes a good value to the admin Worker", () => {
    const env: Record<string, string> = Object.fromEntries(
      secretsEnv()
        .split("\n")
        .filter((l) => l && !l.startsWith("#"))
        .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
    );
    const base = {
      ...env,
      CLOUDHAL_S3_ENDPOINT: "http://store:8333",
      CLOUDHAL_S3_BUCKET: "b",
      CLOUDHAL_CLUSTER_ADVERTISE: "cloudhal-0:7000",
    };
    expect(() => readSettings({ ...base, CLOUDHAL_GC: "bodies:yes" })).toThrow(
      /CLOUDHAL_GC: unknown mode "yes" for bodies/,
    );
    const settings = readSettings({ ...base, CLOUDHAL_GC: "packs:on" });
    expect(JSON.stringify(settings)).toContain('"CLOUDHAL_GC":"packs:on"');
    expect(JSON.stringify(settings)).not.toContain("CLOUDHAL_DIRTY_SET");
    // The switch of #944 beside it: on or off, and a typing mistake is not taken for off.
    for (const value of ["on", "off", " On "])
      expect(readSettings({ ...base, CLOUDHAL_DIRTY_SET: value }).adminVars).toMatchObject({
        CLOUDHAL_DIRTY_SET: value,
      });
    expect(() => readSettings({ ...base, CLOUDHAL_DIRTY_SET: "yes" })).toThrow(
      /CLOUDHAL_DIRTY_SET: "yes" is neither on nor off/,
    );
  });
});
