/**
 * `cloudhal info [--json]` (RFC-0049 §6, phase A) on temp copies of the blog starter: the release
 * from the manifest or, without one, the best-matching release labelled inferred; zone counts that
 * never enter `.cloudhal/` or build output; an edited platform file named with its hook; an
 * owner-added page counted as the owner's; and the documented `--json` shape.
 */
import { statSync } from "node:fs";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CATALOG_VERSION } from "@cloudhal/core-ts/surfaces";
import { afterEach, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli.ts";
import { describeInfo, type InfoReport, info } from "../src/commands/info.ts";
import { starterIndex } from "../src/project-guide/starter-index.ts";
import { ruleFor, ZONES, type Zone } from "../src/project-guide/zones.ts";
import { starterFilter } from "../src/starter-files.ts";
import {
  unreleasedPlatform as unreleasedFromIndex,
  withOldRoute,
} from "./fixtures/doctor-project.ts";
import { cleanup, tmp } from "./fixtures/release-deploy.ts";

const STARTER = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../starters/blog",
);
const PAGE = "src/pages/[...path].astro";
const blog = () =>
  starterIndex().starters.blog as NonNullable<ReturnType<typeof starterIndex>["starters"]["blog"]>;

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

/** A copy of the starter as `cloudhal init` copies it, plus cloudhal.json, site data and build output. */
async function project(): Promise<{ dir: string; copied: string[] }> {
  const dir = path.join(tmp("info-"), "site");
  const keep = await starterFilter(STARTER);
  const copied: string[] = [];
  await cp(STARTER, dir, {
    recursive: true,
    filter: (src) => {
      if (!keep(src)) return false;
      const rel = path.relative(STARTER, src).split(path.sep).join("/");
      if (rel && !statSync(src).isDirectory()) copied.push(rel);
      return true;
    },
  });
  await writeFile(path.join(dir, "cloudhal.json"), '{ "siteId": "site_x" }\n');
  for (const [file, text] of [
    [".cloudhal/local.db", "x"],
    [".cloudhal/media/a.png", "x"],
    ["node_modules/astro/package.json", "{}"],
    ["dist/index.html", "<p>"],
    [".astro/types.d.ts", ""],
  ] as const) {
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await writeFile(path.join(dir, file), text);
  }
  return { dir, copied: copied.sort() };
}

/**
 * Platform files of this checkout whose content no release shipped (empty right after a release;
 * a released global.css plus only doctor --fix's site.css import counts as released).
 */
function unreleasedPlatform(copied: string[]): string[] {
  const unreleased = new Set(unreleasedFromIndex());
  return copied.filter((p) => unreleased.has(p));
}

describe("cloudhal info", () => {
  it("reports the manifest's release, and counts files by zone without entering data or build output", async () => {
    const { dir, copied } = await project();
    await writeFile(
      path.join(dir, "cloudhal.ownership.json"),
      `${JSON.stringify({ schemaVersion: 1, starter: { name: "blog", version: "0.11.0" } })}\n`,
    );
    const r = await info({ projectDir: dir });
    expect(r.manifest).toEqual({
      path: "cloudhal.ownership.json",
      state: "present",
      problem: null,
    });
    expect(r.starter).toEqual({
      name: "blog",
      version: "0.11.0",
      source: false,
      from: "manifest",
      matched: null,
      shipped: null,
    });
    const expected = Object.fromEntries(ZONES.map((z) => [z, 0])) as Record<Zone, number>;
    for (const p of copied) expected[ruleFor(p)?.zone ?? "user"]++;
    expected.merged++; // cloudhal.json
    expected.generated++; // cloudhal.ownership.json
    expected.data++; // .cloudhal/, counted once and never entered
    expect(r.zones).toEqual(expected);
    expect(r.editedPlatform.map((e) => e.path)).toEqual(unreleasedPlatform(copied));
    expect(r.blockTypes).toEqual({ names: ["testimonial"], problem: null });
  });

  it("infers the best-matching release without a manifest, and says when the manifest is invalid", async () => {
    const { dir, copied } = await project();
    const r = await info({ projectDir: dir });
    expect(r.manifest.state).toBe("missing");
    expect(r.starter.from).toBe("inferred");
    expect(blog().versions).toContain(r.starter.version);
    // most of the (thin, RFC-0050 phase D) starter's files are a released copy
    expect(r.starter.matched).toBeGreaterThan(copied.length / 2);
    expect(r.starter.shipped).toBeGreaterThanOrEqual(r.starter.matched ?? 0);
    expect(describeInfo(r).join("\n")).toContain(`blog ${r.starter.version} (inferred:`);
    expect(describeInfo(r)[1]).toBe(`catalog: core ${CATALOG_VERSION}`);

    await writeFile(
      path.join(dir, "cloudhal.ownership.json"),
      '{ "schemaVersion": 1, "zones": {} }\n',
    );
    const bad = await info({ projectDir: dir });
    expect(bad.manifest.state).toBe("invalid");
    expect(bad.manifest.problem).toMatch(/^cloudhal\.ownership\.json: /);
    expect(bad.starter.from).toBe("inferred");
    await writeFile(path.join(dir, "cloudhal.ownership.json"), "x".repeat(70 * 1024));
    expect((await info({ projectDir: dir })).manifest.problem).toMatch(/over 65536 bytes/);
  });

  it("names an edited [...path].astro with its hook, also through a CRLF checkout", async () => {
    // the thin starter ships no route (RFC-0050 phase D): an older release's copy of it
    const { dir, copied } = await project();
    const file = await withOldRoute(dir);
    const text = await readFile(file, "utf8");
    await writeFile(file, text.replaceAll("\n", "\r\n"));
    const crlf = await info({ projectDir: dir });
    expect(crlf.editedPlatform.map((e) => e.path)).toEqual(unreleasedPlatform(copied));

    await writeFile(file, `${text}\n<!-- patched by an agent -->\n`);
    const r = await info({ projectDir: dir });
    expect(r.editedPlatform).toContainEqual({
      path: PAGE,
      hook: "a block type (cloudhal-theme-block) or theme.ts components",
    });
    expect(describeInfo(r).join("\n")).toContain(
      `  ${PAGE} → a block type (cloudhal-theme-block) or theme.ts components`,
    );
  });

  it("counts an owner-added src/pages/about.astro as the owner's, never as an edited platform file", async () => {
    const { dir } = await project();
    const before = await info({ projectDir: dir });
    await mkdir(path.join(dir, "src/pages"), { recursive: true });
    await writeFile(path.join(dir, "src/pages/about.astro"), "<h1>About</h1>\n");
    const after = await info({ projectDir: dir });
    expect(after.zones).toEqual({ ...before.zones, user: before.zones.user + 1 });
    expect(after.editedPlatform).toEqual(before.editedPlatform);
    expect(after.editedPlatform.map((e) => e.path)).not.toContain("src/pages/about.astro");
  });

  it("prints the documented --json shape: fixed keys, sorted arrays; --json is info's only", async () => {
    const { dir } = await project();
    await withOldRoute(dir);
    await writeFile(path.join(dir, "src/pages/about.astro"), "<h1>About</h1>\n");
    for (const p of ["src/styles/global.css", PAGE]) {
      const f = path.join(dir, p);
      await writeFile(f, `${await readFile(f, "utf8")}\n/* mine */\n`);
    }
    vi.spyOn(process, "cwd").mockReturnValue(dir);
    let out = "";
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      out += String(chunk);
      return true;
    });
    expect(await main(["info", "--json"])).toBe(0);
    const r = JSON.parse(out) as InfoReport;
    expect(Object.keys(r)).toEqual([
      "schemaVersion",
      "cli",
      "catalogVersion",
      "manifest",
      "starter",
      "zones",
      "editedPlatform",
      "blockTypes",
    ]);
    expect(r.schemaVersion).toBe(1);
    expect(Object.keys(r.cli)).toEqual(["version"]);
    expect(r.catalogVersion).toBe(CATALOG_VERSION);
    expect(Object.keys(r.manifest)).toEqual(["path", "state", "problem"]);
    expect(Object.keys(r.starter)).toEqual([
      "name",
      "version",
      "source",
      "from",
      "matched",
      "shipped",
    ]);
    expect(Object.keys(r.zones)).toEqual([...ZONES]);
    expect(Object.keys(r.blockTypes)).toEqual(["names", "problem"]);
    const edited = r.editedPlatform.map((e) => e.path);
    expect(edited).toEqual([...edited].sort());
    expect(edited).toEqual(expect.arrayContaining([PAGE, "src/styles/global.css"]));
    for (const e of r.editedPlatform) expect(Object.keys(e)).toEqual(["path", "hook"]);
    expect(r.blockTypes.names).toEqual([...r.blockTypes.names].sort());
    expect(r).toEqual(JSON.parse(JSON.stringify(await info({ projectDir: dir }))));
    await expect(main(["dev", "--json"])).rejects.toThrow(
      "cloudhal dev does not take --json (only cloudhal info and cloudhal doctor do)",
    );
  });
});
