/**
 * ADR-0053 §1 and §5: no workspace package depends on `@ui-sdk/*` (UI SDK is a structural
 * reference, not a dependency). Test-only use needs its own decision, recorded in
 * `TEST_ONLY_ALLOWED` as a devDependency of one package; the list is empty today.
 */
import type { Dirent } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const FIELDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

/** Approved test-only uses (ADR-0053 §5): `<package dir>` → devDependency names. */
const TEST_ONLY_ALLOWED: Readonly<Record<string, readonly string[]>> = {};

/** `<dir>:<field>:<name>` for each `@ui-sdk/*` dependency the allowlist does not cover. */
function uiSdkDependencies(dir: string, pkg: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const field of FIELDS) {
    const deps = pkg[field];
    if (typeof deps !== "object" || deps === null) continue;
    for (const name of Object.keys(deps)) {
      if (!name.startsWith("@ui-sdk/")) continue;
      const allowed = field === "devDependencies" && TEST_ONLY_ALLOWED[dir]?.includes(name);
      if (!allowed) out.push(`${dir}:${field}:${name}`);
    }
  }
  return out;
}

/** The workspace's package dirs, from the one- and two-level globs in pnpm-workspace.yaml. */
async function workspaceDirs(): Promise<string[]> {
  const yaml = await readFile(path.join(ROOT, "pnpm-workspace.yaml"), "utf8");
  const lines = yaml.split("\n");
  const globs: string[] = [];
  for (const line of lines.slice(lines.indexOf("packages:") + 1)) {
    if (!line.startsWith("  - ")) break;
    globs.push(line.slice(4).trim());
  }
  expect(globs.length).toBeGreaterThan(0);
  const dirs = ["."];
  const expand = async (base: string, depth: number): Promise<void> => {
    let entries: Dirent[];
    try {
      entries = await readdir(path.join(ROOT, base), { withFileTypes: true });
    } catch {
      return; // a glob with no directory yet (capabilities/*/*)
    }
    for (const e of entries) {
      if (!e.isDirectory() || e.name === "node_modules" || e.name.startsWith(".")) continue;
      const dir = `${base}/${e.name}`;
      if (depth > 1) await expand(dir, depth - 1);
      else dirs.push(dir);
    }
  };
  for (const glob of globs) {
    const [base, ...stars] = glob.split("/");
    expect(stars.every((s) => s === "*")).toBe(true);
    await expand(base as string, stars.length);
  }
  return dirs;
}

describe("no @ui-sdk/* dependency (ADR-0053)", () => {
  it("refuses @ui-sdk/* in any field, and outside devDependencies even when listed", () => {
    expect(
      uiSdkDependencies("apps/x", {
        dependencies: { "@ui-sdk/web": "0.1.0", react: "19" },
        devDependencies: { "@ui-sdk/core": "0.1.0" },
        peerDependencies: { "@ui-sdkx/other": "1" },
      }),
    ).toEqual(["apps/x:dependencies:@ui-sdk/web", "apps/x:devDependencies:@ui-sdk/core"]);
  });

  it("finds none in the workspace's package.json files or its catalog", async () => {
    const dirs = await workspaceDirs();
    expect(dirs).toEqual(expect.arrayContaining([".", "packages/core-ts", "apps/studio"]));
    const found: string[] = [];
    for (const dir of dirs) {
      let text: string;
      try {
        text = await readFile(path.join(ROOT, dir, "package.json"), "utf8");
      } catch {
        continue;
      }
      found.push(...uiSdkDependencies(dir, JSON.parse(text) as Record<string, unknown>));
    }
    expect(found).toEqual([]);
    expect(await readFile(path.join(ROOT, "pnpm-workspace.yaml"), "utf8")).not.toContain(
      "@ui-sdk/",
    );
  });
});
