/**
 * #824 (#814): `CLOUDHAL_TEST_SKIP_MINIFLARE` is set only by the contributor setup run; main CI
 * runs every Miniflare half and guards against the switch. Text checks, no YAML dependency.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ROOT } from "./fixtures/release-bundle/workflow-text.ts";

const SWITCH = "CLOUDHAL_TEST_SKIP_MINIFLARE";
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

describe("the Miniflare skip switch (#824)", () => {
  it("is set by contributor.yml only", () => {
    expect(read(".github/workflows/contributor.yml")).toContain(`${SWITCH}: "1"`);
    for (const file of [".github/workflows/ci.yml", "package.json", "turbo.json"]) {
      const text = read(file);
      // A YAML env entry (`NAME: value`) or a shell assignment (`NAME=value`); `${NAME:-}` reads it.
      const sets = text.split("\n").some((line) => {
        const at = line.indexOf(SWITCH);
        const next = at < 0 ? "" : line.slice(at + SWITCH.length, at + SWITCH.length + 2);
        return next === ": " || next.startsWith("=");
      });
      expect(sets, file).toBe(false);
    }
  });

  it("reaches vitest through turbo, whose strict env mode drops undeclared variables", () => {
    const turbo = JSON.parse(read("turbo.json")) as { tasks: { test: { env?: string[] } } };
    expect(turbo.tasks.test.env).toContain(SWITCH);
  });

  it("makes ci.yml fail when it is set", () => {
    expect(read(".github/workflows/ci.yml")).toContain(`test -z "\${${SWITCH}:-}"`);
  });

  it("is explained in CONTRIBUTING.md, with the 30-minute promise unchanged", () => {
    const doc = read("CONTRIBUTING.md");
    expect(doc).toContain(`${SWITCH}=1`);
    expect(doc).toContain("in under 30 minutes");
  });
});
