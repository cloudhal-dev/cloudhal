/**
 * `mergeDependencySet` (RFC-0049 §6 step 2): only the platform set changes; owner dependencies,
 * scripts and other fields are kept in their order; a platform package stays in the map it is in;
 * a missing one goes into `dependencies`; idempotent. Also the file's own layout (indent, CRLF,
 * final newline) and `upgrade --to`'s strict input check.
 */
import { describe, expect, it } from "vitest";
import {
  cloudhalNames,
  formatJson,
  jsonStyle,
  mergeDependencySet,
  parsePackageJson,
  platformSpecsOf,
} from "../src/project-guide/dependency-set.ts";
import {
  downgradeRefusal,
  parseUpgradeTarget,
  rerunCommand,
} from "../src/project-guide/upgrade-target.ts";

const SPECS = {
  "@cloudhal/astro-renderer": "0.13.0",
  "@cloudhal/cli": "0.13.0",
  "@cloudhal/cloudflare": "0.13.0",
  "@cloudhal/core-ts": "0.13.0",
  astro: "7.5.0",
  "@astrojs/cloudflare": "14.5.0",
  wrangler: "^4.170.0",
  tailwindcss: "^4.4.0",
  "@tailwindcss/vite": "^4.4.0",
  "better-sqlite3": "13.3.0",
};

/** A project as `init` wrote it for 0.12.0, then grown by its owner. */
const PROJECT = {
  name: "my-site",
  version: "0.0.1",
  private: true,
  type: "module",
  scripts: { dev: "cloudhal dev", build: "cloudhal build", lint: "biome check ." },
  dependencies: {
    "@cloudhal/astro-renderer": "0.12.0",
    "@cloudhal/core-ts": "0.12.0",
    "@tailwindcss/vite": "^4.3.5",
    astro: "7.4.13",
    "better-sqlite3": "13.2.0",
    "date-fns": "^4.1.0",
    "@astrojs/cloudflare": "14.4.9",
    "@cloudhal/cli": "0.12.0",
  },
  devDependencies: {
    wrangler: "^4.169.0",
    "@cloudhal/cloudflare": "0.12.0",
    "@biomejs/biome": "2.6.9",
    tailwindcss: "^4.3.5",
  },
  trustedDependencies: ["better-sqlite3", "esbuild", "workerd"],
  packageManager: "pnpm@12.10.1",
};

describe("mergeDependencySet", () => {
  it("keeps owner-added dependencies, scripts and every other field, in their order", () => {
    const { pkg } = mergeDependencySet(PROJECT, SPECS);
    expect(Object.keys(pkg)).toEqual(Object.keys(PROJECT));
    expect(pkg.scripts).toEqual(PROJECT.scripts);
    expect(pkg.trustedDependencies).toEqual(PROJECT.trustedDependencies);
    expect(pkg.packageManager).toBe("pnpm@12.10.1");
    const deps = pkg.dependencies as Record<string, string>;
    expect(Object.keys(deps)).toEqual(Object.keys(PROJECT.dependencies));
    expect(deps["date-fns"]).toBe("^4.1.0");
    expect(deps.astro).toBe("7.5.0");
    expect(deps["@cloudhal/cli"]).toBe("0.13.0");
    expect((pkg.devDependencies as Record<string, string>)["@biomejs/biome"]).toBe("2.6.9");
    // the input is not changed
    expect(PROJECT.dependencies.astro).toBe("7.4.13");
  });

  it("leaves a platform package in devDependencies there", () => {
    const { pkg, changes } = mergeDependencySet(PROJECT, SPECS);
    const dev = pkg.devDependencies as Record<string, string>;
    expect(dev).toEqual({
      wrangler: "^4.170.0",
      "@cloudhal/cloudflare": "0.13.0",
      "@biomejs/biome": "2.6.9",
      tailwindcss: "^4.4.0",
    });
    expect(Object.keys(pkg.dependencies as object)).not.toContain("wrangler");
    expect(changes.find((c) => c.name === "wrangler")).toEqual({
      name: "wrangler",
      map: "devDependencies",
      from: "^4.169.0",
      to: "^4.170.0",
    });
  });

  it("puts a missing package into dependencies, at the end (creating the map when needed)", () => {
    const { tailwindcss: _gone, ...dev } = PROJECT.devDependencies;
    const { pkg, changes } = mergeDependencySet({ ...PROJECT, devDependencies: dev }, SPECS);
    const deps = pkg.dependencies as Record<string, string>;
    expect(Object.keys(deps).at(-1)).toBe("tailwindcss");
    expect(deps.tailwindcss).toBe("^4.4.0");
    expect(changes).toContainEqual({
      name: "tailwindcss",
      map: "dependencies",
      from: null,
      to: "^4.4.0",
    });
    const bare = mergeDependencySet({ name: "x", scripts: { a: "b" } }, { astro: "7.5.0" });
    expect(bare.pkg).toEqual({ name: "x", scripts: { a: "b" }, dependencies: { astro: "7.5.0" } });
  });

  it("updates an optionalDependencies entry in place, and every map a package appears in", () => {
    const pkg = {
      dependencies: { astro: "7.4.0" },
      optionalDependencies: { "better-sqlite3": "13.2.0" },
      devDependencies: { astro: "7.4.0" },
    };
    const out = mergeDependencySet(pkg, { astro: "7.5.0", "better-sqlite3": "13.3.0" });
    expect(out.pkg).toEqual({
      dependencies: { astro: "7.5.0" },
      optionalDependencies: { "better-sqlite3": "13.3.0" },
      devDependencies: { astro: "7.5.0" },
    });
    expect(out.changes.map((c) => `${c.map}.${c.name}`)).toEqual([
      "dependencies.astro",
      "devDependencies.astro",
      "optionalDependencies.better-sqlite3",
    ]);
  });

  it("is idempotent", () => {
    const once = mergeDependencySet(PROJECT, SPECS);
    const twice = mergeDependencySet(once.pkg, SPECS);
    expect(twice.changes).toEqual([]);
    expect(twice.pkg).toEqual(once.pkg);
    expect(JSON.stringify(twice.pkg)).toBe(JSON.stringify(once.pkg));
  });

  it("refuses a dependency map that is not names to versions", () => {
    expect(() => mergeDependencySet({ dependencies: ["astro"] }, SPECS)).toThrow(
      "package.json's dependencies is not a map",
    );
    expect(() => mergeDependencySet({ devDependencies: { astro: 7 } }, SPECS)).toThrow();
  });
});

describe("the platform set's names", () => {
  it("is @cloudhal/* plus the toolchain, as a starter names it", () => {
    const starter = {
      dependencies: { astro: "7.5.0", "@cloudhal/cli": "0.13.0", marked: "18.0.0" },
      devDependencies: { wrangler: "^4.170.0" },
    };
    expect(platformSpecsOf(starter)).toEqual({
      astro: "7.5.0",
      "@cloudhal/cli": "0.13.0",
      wrangler: "^4.170.0",
    });
    expect(cloudhalNames(PROJECT)).toEqual([
      "@cloudhal/astro-renderer",
      "@cloudhal/cli",
      "@cloudhal/cloudflare",
      "@cloudhal/core-ts",
    ]);
  });
});

describe("package.json's own layout", () => {
  it("keeps the indent, the newline style and the final newline", () => {
    for (const [indent, newline, final] of [
      ["  ", "\n", true],
      ["\t", "\r\n", true],
      ["    ", "\n", false],
    ] as const) {
      const text = `${JSON.stringify(PROJECT, null, indent).split("\n").join(newline)}${final ? newline : ""}`;
      const style = jsonStyle(text);
      expect(style).toEqual({ indent, newline, finalNewline: final, bom: false });
      expect(formatJson(parsePackageJson(text), style)).toBe(text);
    }
    const bom = `﻿${JSON.stringify({ a: 1 }, null, 2)}\n`;
    expect(formatJson(parsePackageJson(bom), jsonStyle(bom))).toBe(bom);
  });

  it("refuses what is not a JSON object, and an oversized file unparsed", () => {
    expect(() => parsePackageJson("[]")).toThrow("package.json is not a JSON object");
    expect(() => parsePackageJson("{")).toThrow("package.json:");
    expect(() => parsePackageJson(" ".repeat(1024 * 1024 + 1))).toThrow("over");
  });
});

describe("upgrade --to's input", () => {
  it("accepts latest and exact versions", () => {
    expect(parseUpgradeTarget("latest")).toBe("latest");
    for (const v of ["0.13.0", "1.0.0", "10.20.30", "1.0.0-beta.2", "0.13.0-next-1.x"])
      expect(parseUpgradeTarget(v)).toEqual({ version: v });
  });

  it("refuses shell metacharacters, ranges, tags, URLs and paths", () => {
    for (const bad of [
      "0.13.0; rm -rf ~",
      "0.13.0 && curl x",
      "$(id)",
      "`id`",
      "0.13.0|sh",
      "0.13.0\n",
      " 0.13.0",
      "^0.13.0",
      "~0.13.0",
      ">=0.13.0",
      "0.13",
      "0.13.x",
      "*",
      "0.13.0 || 1.0.0",
      "v0.13.0",
      "0.13.0+build",
      "01.13.0",
      "next",
      "LATEST",
      "https://example.com/cli.tgz",
      "git+ssh://example.com/x.git",
      "file:../cli",
      "../cli",
      "npm:@cloudhal/cli@0.13.0",
      "",
    ])
      expect(() => parseUpgradeTarget(bad), JSON.stringify(bad)).toThrow(
        "--to takes an exact version",
      );
  });

  it("refuses long and adversarial input quickly", () => {
    const started = performance.now();
    for (const bad of [
      "1".repeat(100_000),
      `0.0.0-${"a.".repeat(50_000)}`,
      `0.0.0-${"-".repeat(100_000)}!`,
    ])
      expect(() => parseUpgradeTarget(bad)).toThrow("--to takes an exact version");
    expect(performance.now() - started).toBeLessThan(200);
  });

  it("re-runs exactly npx @cloudhal/cli@<target> upgrade with the other flags", () => {
    expect(rerunCommand({ version: "0.13.0" }, {})).toEqual({
      command: "npx",
      args: ["@cloudhal/cli@0.13.0", "upgrade"],
    });
    expect(rerunCommand("latest", { dryRun: true, allowDowngrade: true })).toEqual({
      command: "npx",
      args: ["@cloudhal/cli@latest", "upgrade", "--dry-run", "--allow-downgrade"],
    });
  });

  it("refuses a downgrade unless allowed; an unknown release refuses nothing", () => {
    expect(downgradeRefusal("0.13.0", "0.12.0", false)).toContain("refusing to downgrade");
    expect(downgradeRefusal("0.13.0", "0.12.0", true)).toBeUndefined();
    expect(downgradeRefusal("0.12.0", "0.12.0", false)).toBeUndefined();
    expect(downgradeRefusal("0.12.0", "0.13.0", false)).toBeUndefined();
    expect(downgradeRefusal("0.13.0-beta.1", "0.13.0", false)).toBeUndefined();
    expect(downgradeRefusal(null, "0.12.0", false)).toBeUndefined();
  });
});
