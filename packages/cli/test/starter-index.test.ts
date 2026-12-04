/**
 * RFC-0049 §1 and §3, phase A: the starter index's shape, every current `starters/blog` file in
 * exactly one zone, every index path classified by today's rules, and the index's answers (zone,
 * hook, unedited copy, best-matching release).
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { compareVersions, tagVersion } from "../../../scripts/starter-index.ts";
import {
  bestMatchingRelease,
  contentHash,
  hookFor,
  isUneditedPlatform,
  starterIndex,
  zoneOf,
} from "../src/project-guide/starter-index.ts";
import {
  GENERATED_PATHS,
  MERGED_PATHS,
  PLATFORM_HOOKS,
  ruleFor,
  STARTER_PLATFORM_PATHS,
  USER_PATHS,
  ZONES,
} from "../src/project-guide/zones.ts";
import { STARTER_SKIP } from "../src/starter-files.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const STARTER = path.join(ROOT, "starters/blog");
const RELEASE = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

/** The starter's files as `cloudhal init` copies them from this checkout. */
function starterFiles(): string[] {
  const out = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "."],
    { cwd: STARTER, encoding: "utf8" },
  );
  return out
    .split("\0")
    .filter((p) => p && !p.split("/").some((part) => STARTER_SKIP.has(part)))
    .sort();
}

const blog = () => {
  const entry = starterIndex().starters.blog;
  if (!entry) throw new Error("no blog starter in the index");
  return entry;
};

describe("the starter index", () => {
  it("has the RFC-0049 §3 shape", () => {
    const index = starterIndex();
    expect(index.schemaVersion).toBe(1);
    expect(Object.keys(index.starters)).toEqual(["blog"]);
    const { versions, files } = blog();
    expect(versions.every((v) => RELEASE.test(v))).toBe(true);
    expect([...versions].sort(compareVersions)).toEqual(versions);
    expect(new Set(versions).size).toBe(versions.length);
    expect(Object.keys(files)).toEqual(Object.keys(files).sort());
    for (const [p, file] of Object.entries(files)) {
      expect(ZONES, p).toContain(file.zone);
      if (file.zone === "platform") expect(file.hook, p).toMatch(/\S/);
      else expect(file.hook, p).toBeUndefined();
      const seen = new Set<string>();
      for (const [hash, shippedIn] of Object.entries(file.sha256)) {
        expect(hash, p).toMatch(/^[0-9a-f]{64}$/);
        expect(shippedIn.length, p).toBeGreaterThan(0);
        expect([...shippedIn].sort(compareVersions), p).toEqual(shippedIn);
        for (const v of shippedIn) {
          expect(versions, `${p} ${v}`).toContain(v);
          expect(seen.has(v), `${p} ships twice in ${v}`).toBe(false);
          seen.add(v);
        }
      }
    }
  });

  it("covers every released version, the CLI's own included", () => {
    const { versions } = blog();
    expect(versions[0]).toBe("0.1.0");
    expect(versions).toContain("0.12.0");
    const cli = JSON.parse(readFileSync(path.join(ROOT, "packages/cli/package.json"), "utf8")) as {
      version: string;
    };
    if (RELEASE.test(cli.version)) expect(versions).toContain(cli.version);
    // With the release tags fetched (a full clone), every one of them is in the index.
    const tags = execFileSync("git", ["tag", "-l", "@cloudhal/cli@*", "v*"], {
      cwd: ROOT,
      encoding: "utf8",
    })
      .split("\n")
      .map((t) => tagVersion(t))
      .filter((v): v is string => v !== undefined);
    for (const v of tags) expect(versions).toContain(v);
  });

  it("names release tags, never prereleases or dry runs", () => {
    expect(tagVersion("@cloudhal/cli@0.3.3")).toBe("0.3.3");
    expect(tagVersion("v0.12.0")).toBe("0.12.0");
    expect(tagVersion("v0.13.0-rc.1")).toBeUndefined();
    expect(tagVersion("v0.12.0-dry-run")).toBeUndefined();
    expect(tagVersion("create-cloudhal@0.3.3")).toBeUndefined();
    expect(tagVersion(`v0.1.${"1".repeat(100_000)}`)).toBeUndefined();
  });

  it("puts every current starters/blog file in exactly one zone, the index's", () => {
    const exact = [
      Object.keys(PLATFORM_HOOKS),
      [...USER_PATHS],
      [...MERGED_PATHS],
      [...GENERATED_PATHS],
    ];
    const all = exact.flat();
    expect(new Set(all).size, "exact zone lists overlap").toBe(all.length);
    const { files } = blog();
    const current = starterFiles();
    expect(current.length).toBeGreaterThan(50);
    for (const p of current) {
      const rule = ruleFor(p);
      expect(rule, `${p} has no zone rule`).toBeDefined();
      // The index lists released files only: a file added since the last release (RFC-0049 phase
      // B's src/styles/site.css) joins it with the next release's `--update`. Until then it must
      // not be a platform file, which a project would count as its owner's.
      if (!files[p]) expect(rule?.zone, `${p} is unreleased`).not.toBe("platform");
      else expect(files[p]?.zone, p).toBe(rule?.zone);
      expect(zoneOf(p), p).toBe(rule?.zone);
    }
    expect(USER_PATHS.has("src/styles/site.css")).toBe(true);
  });

  it("names the starter's platform files in STARTER_PLATFORM_PATHS (the AGENTS.md block's list)", () => {
    const platform = starterFiles().filter((p) => ruleFor(p)?.zone === "platform");
    expect(platform.sort()).toEqual([...STARTER_PLATFORM_PATHS].sort());
    // RFC-0050 phase D, the thin layout: no route, layout, middleware or package stylesheet
    expect(platform.filter((p) => p.startsWith("src/pages/") || p.includes("features/"))).toEqual(
      [],
    );
  });

  it("classifies every path any release shipped by today's rules", () => {
    for (const [p, file] of Object.entries(blog().files)) {
      const rule = ruleFor(p);
      expect(rule, `${p} has no zone rule`).toBeDefined();
      expect({ zone: file.zone, hook: file.hook }, p).toEqual({
        zone: rule?.zone,
        hook: rule?.hook,
      });
    }
  });
});

describe("the index's answers", () => {
  it("zones paths no release shipped by the fixed rules, else as the owner's", () => {
    expect(zoneOf("src/pages/about.astro")).toBe("user");
    expect(zoneOf("src/styles/features/mine.css")).toBe("user");
    expect(zoneOf("src/pages/[...path].astro")).toBe("platform");
    expect(zoneOf("public/_headers")).toBe("platform");
    expect(zoneOf("public/fonts/v1/inter-OFL.txt")).toBe("user");
    expect(zoneOf("AGENTS.md")).toBe("merged");
    expect(zoneOf("cloudhal.json")).toBe("merged");
    expect(zoneOf("cloudhal.ownership.json")).toBe("generated");
    expect(zoneOf(".agents/skills/cloudhal-theme-block/SKILL.md")).toBe("generated");
    expect(zoneOf(".agents/skills/mine/SKILL.md")).toBe("user");
    expect(zoneOf(".cloudhal/local.db")).toBe("data");
    for (const p of [
      "node_modules/x/index.js",
      "dist/index.html",
      ".astro/types.d.ts",
      ".git/HEAD",
    ])
      expect(zoneOf(p), p).toBeUndefined();
  });

  it("names the hook of a platform path only", () => {
    expect(hookFor("src/pages/[...path].astro")).toBe(
      "a block type (cloudhal-theme-block) or theme.ts components",
    );
    expect(hookFor("src/styles/global.css")).toMatch(/site\.css/);
    expect(hookFor("src/theme.ts")).toBeUndefined();
    expect(hookFor("src/pages/about.astro")).toBeUndefined();
  });

  it("knows a released platform copy, also with CRLF line endings, from an edited one", () => {
    // the thin starter ships no route (RFC-0050 phase D): 0.8.0's, frozen as a test fixture
    const file = "src/pages/[...path].astro";
    const bytes = readFileSync(path.join(ROOT, "packages/cli/test/fixtures/theme-v0.8.0", file));
    expect(Object.keys(blog().files[file]?.sha256 ?? {})).toContain(contentHash(bytes));
    expect(isUneditedPlatform(file, bytes)).toBe(true);
    const text = new TextDecoder().decode(bytes);
    expect(isUneditedPlatform(file, Buffer.from(text.replaceAll("\n", "\r\n")))).toBe(true);
    expect(isUneditedPlatform(file, Buffer.from(`${text}\n<!-- mine -->\n`))).toBe(false);
    expect(
      isUneditedPlatform("src/theme.ts", readFileSync(path.join(STARTER, "src/theme.ts"))),
    ).toBe(false);
  });

  it("matches a release's files to that release (or a later one with the same files)", () => {
    const { files } = blog();
    for (const version of ["0.3.3", "0.6.4", "0.12.0"]) {
      const project = new Map<string, string>();
      for (const [p, file] of Object.entries(files))
        for (const [hash, shippedIn] of Object.entries(file.sha256))
          if (shippedIn.includes(version)) project.set(p, hash);
      const best = bestMatchingRelease(project);
      expect(best?.matched, version).toBe(project.size);
      expect(compareVersions(best?.version ?? "0.0.0", version), version).toBeGreaterThanOrEqual(0);
      for (const [p, hash] of project) expect(files[p]?.sha256[hash], p).toContain(best?.version);
    }
    expect(bestMatchingRelease(new Map([["src/theme.ts", "0".repeat(64)]]))).toBeUndefined();
  });
});
