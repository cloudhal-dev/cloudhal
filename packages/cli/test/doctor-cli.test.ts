/**
 * `cloudhal doctor [--json] [--fix]` (RFC-0049 §6, phase C) on temp copies of the blog starter: a
 * fixture for each code with its level; an edited `[...path].astro` named with its hook; owner-added
 * files raising nothing; a peer-range violation as an error (exit 1); `--fix` writing only what §6
 * allows, idempotent, adding the `site.css` import only to an unedited `global.css`; the documented
 * `--json` shape.
 */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli.ts";
import { type DoctorReport, describeDoctor, doctor } from "../src/commands/doctor.ts";
import { DOCTOR_CODES, DOCTOR_LEVELS } from "../src/project-guide/doctor-checks.ts";
import { MANIFEST_FILE } from "../src/project-guide/guide-files.ts";
import {
  GLOBAL_CSS,
  SITE_CSS,
  SITE_CSS_IMPORT,
  SITE_CSS_IMPORT_BLOCK,
} from "../src/project-guide/site-css.ts";
import { starterIndex } from "../src/project-guide/starter-index.ts";
import {
  changedPaths,
  cleanProject,
  installLinked,
  installPackage,
  PAGE,
  PAGE_HOOK,
  RELEASED_GLOBAL_CSS,
  snapshotFiles,
  starterCopy,
  unreleasedPlatform,
  withOldRoute,
} from "./fixtures/doctor-project.ts";
import { cleanup } from "./fixtures/release-deploy.ts";

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

const find = (r: DoctorReport, code: string) => r.findings.find((f) => f.code === code);
const codes = (r: DoctorReport) => r.findings.map((f) => f.code);
/** The findings a clean copy of this checkout may have: unreleased platform files only. */
const edited = (r: DoctorReport) => find(r, "platform_edited")?.paths ?? [];
const UNRELEASED = unreleasedPlatform();

async function append(dir: string, rel: string, text: string): Promise<void> {
  const file = path.join(dir, rel);
  await writeFile(file, `${await readFile(file, "utf8")}${text}`);
}

describe("cloudhal doctor: a clean project", () => {
  it("has no findings beyond unreleased platform files, and exits 0", async () => {
    const dir = await cleanProject();
    const r = await doctor({ projectDir: dir });
    expect(r.ok).toBe(true);
    expect(r.starter.from).toBe("manifest");
    expect(codes(r).filter((c) => c !== "platform_edited")).toEqual([]);
    expect(edited(r)).toEqual(UNRELEASED);
  });

  it("raises nothing for an owner-added src/pages/about.astro or src/styles/features/mine.css", async () => {
    const dir = await cleanProject();
    const before = await doctor({ projectDir: dir });
    await mkdir(path.join(dir, "src/pages")); // the thin starter has none (RFC-0050)
    await writeFile(path.join(dir, "src/pages/about.astro"), "<h1>About</h1>\n");
    await writeFile(path.join(dir, "src/styles/features/mine.css"), ".mine { color: red }\n");
    await append(dir, SITE_CSS, ".site { margin: 0 }\n");
    expect(await doctor({ projectDir: dir })).toEqual(before);
  });
});

describe("cloudhal doctor: one fixture per code", () => {
  it("has exactly RFC-0049 §6's codes and levels", () => {
    expect(DOCTOR_LEVELS).toEqual({
      manifest_missing: "warn",
      platform_edited: "warn",
      platform_mixed: "info",
      agent_files_stale: "warn",
      toolchain_skew: "error",
      cli_behind: "warn",
      skills_dir: "info",
      block_name_shadows_primitive: "warn", // RFC-0051 §2
      override_missing_slots: "warn", // RFC-0052 §5
      legacy_markup_selectors: "warn", // RFC-0052 §6: info under markup 1
      origin_trial_expired: "warn", // RFC-0056 §5
      origin_trial_unreadable: "warn",
      origin_trial_origin: "warn",
      passwordless_accounts: "warn", // RFC-0060 P7: info while nobody is locked out
    });
    expect([...DOCTOR_CODES].sort()).toEqual(Object.keys(DOCTOR_LEVELS).sort());
  });

  it("manifest_missing (warn): no manifest, or an invalid one; --fix writes only a missing one", async () => {
    const dir = await cleanProject();
    const manifest = path.join(dir, MANIFEST_FILE);
    const valid = await readFile(manifest, "utf8");
    await rm(manifest);
    const r = await doctor({ projectDir: dir });
    expect(find(r, "manifest_missing")).toMatchObject({ level: "warn", paths: [MANIFEST_FILE] });
    expect(r.starter.from).toBe("inferred");
    expect(r.ok).toBe(true);
    const fixed = await doctor({ projectDir: dir, fix: true });
    expect(fixed.fixed).toEqual([MANIFEST_FILE]);
    expect(await readFile(manifest, "utf8")).toBe(valid);
    expect(starterIndex().starters.blog?.versions).toContain(JSON.parse(valid).starter.version);

    await writeFile(manifest, '{ "schemaVersion": 1, "zones": {} }\n');
    const invalid = await doctor({ projectDir: dir, fix: true });
    expect(find(invalid, "manifest_missing")?.message).toMatch(/^cloudhal\.ownership\.json: /);
    expect(invalid.fixed).toEqual([]);
    expect(invalid.manual.join("\n")).toMatch(/fix it, or delete it/);
    expect(await readFile(manifest, "utf8")).toBe('{ "schemaVersion": 1, "zones": {} }\n');
  });

  it("platform_edited (warn): an edited [...path].astro (an older release's) is named with its hook", async () => {
    const dir = await cleanProject();
    await withOldRoute(dir);
    await append(dir, PAGE, "\n<!-- patched by an agent -->\n");
    const r = await doctor({ projectDir: dir });
    const f = find(r, "platform_edited");
    expect(f?.level).toBe("warn");
    expect(f?.paths).toContain(PAGE);
    expect(f?.hooks).toContainEqual({ path: PAGE, hook: PAGE_HOOK });
    expect(r.ok).toBe(true);
    expect(describeDoctor(r).join("\n")).toContain(`  ${PAGE} → ${PAGE_HOOK}`);
    // CRLF line endings are no edit
    const crlf = await starterCopy();
    const page = await withOldRoute(crlf);
    await writeFile(page, (await readFile(page, "utf8")).replaceAll("\n", "\r\n"));
    expect(edited(await doctor({ projectDir: crlf }))).toEqual(UNRELEASED);
  });

  it("platform_mixed (info): an unedited platform file from an older release", async () => {
    const dir = await cleanProject();
    await withOldRoute(dir);
    const r = await doctor({ projectDir: dir });
    const f = find(r, "platform_mixed");
    expect(f).toMatchObject({ level: "info", paths: [PAGE] });
    expect(f?.message).toContain("0.3.10");
    expect(edited(r)).not.toContain(PAGE);
    expect(r.ok).toBe(true);
  });

  it("agent_files_stale (warn): a stale block, a missing CLAUDE.md line or diverging skill copies", async () => {
    const dir = await cleanProject();
    const claudeSkill = ".claude/skills/cloudhal-theme-block/SKILL.md";
    await append(dir, claudeSkill, "\nmine\n");
    await writeFile(path.join(dir, "CLAUDE.md"), "Be brief.\n");
    const r = await doctor({ projectDir: dir });
    const f = find(r, "agent_files_stale");
    expect(f).toMatchObject({ level: "warn", paths: [claudeSkill, "CLAUDE.md"] });
    expect(f?.message).toContain("the .agents and .claude copies of cloudhal-theme-block differ");
    const fixed = await doctor({ projectDir: dir, fix: true });
    expect(fixed.fixed).toEqual([claudeSkill, "CLAUDE.md"]);
    expect(await readFile(path.join(dir, "CLAUDE.md"), "utf8")).toBe("Be brief.\n@AGENTS.md\n");
    expect(find(fixed, "agent_files_stale")).toBeUndefined();

    // broken markers: reported, and --fix writes no agent file
    const agents = path.join(dir, "AGENTS.md");
    await writeFile(agents, `${await readFile(agents, "utf8")}\n${await readFile(agents, "utf8")}`);
    const broken = await doctor({ projectDir: dir, fix: true });
    expect(find(broken, "agent_files_stale")?.message).toMatch(/2 cloudhal-agent-rules BEGIN/);
    expect(broken.fixed).toEqual([]);
    expect(broken.manual.join("\n")).toMatch(/agent files not written/);
  });

  it("toolchain_skew (error): a peer range violated, resolved through a pnpm-style store; exit 1", async () => {
    const dir = await cleanProject();
    await installPackage(dir, { name: "wrangler", version: "4.150.0" });
    await installPackage(dir, { name: "astro", version: "7.4.13" });
    // pnpm keeps @cloudflare/vite-plugin beside @astrojs/cloudflare, not in the project's node_modules
    await installLinked(dir, "cf", {
      name: "@astrojs/cloudflare",
      version: "14.4.9",
      peerDependencies: { astro: "^7.4.0", wrangler: "^4.125.0" },
    });
    await installPackage(path.join(dir, "node_modules/.pnpm/cf"), {
      name: "@cloudflare/vite-plugin",
      version: "1.70.2",
      peerDependencies: { vite: "^8.0.0", wrangler: "^4.168.0" },
    });
    // @astrojs/cloudflare is optional for the renderer, but checked when installed
    await installPackage(dir, {
      name: "@cloudhal/astro-renderer",
      version: "0.12.0",
      peerDependencies: { astro: "^7.4.0", "@astrojs/cloudflare": "^14.3.0", nope: "workspace:*" },
    });
    const r = await doctor({ projectDir: dir });
    expect(r.ok).toBe(false);
    expect(r.findings[0]).toMatchObject({
      code: "toolchain_skew",
      level: "error",
      paths: [],
      packages: [
        {
          name: "wrangler",
          version: "4.150.0",
          range: "^4.168.0",
          by: "@cloudflare/vite-plugin@1.70.2",
        },
      ],
    });

    vi.spyOn(process, "cwd").mockReturnValue(dir);
    vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await main(["doctor"])).toBe(1);
    await installPackage(dir, { name: "wrangler", version: "4.169.0" });
    expect(find(await doctor({ projectDir: dir }), "toolchain_skew")).toBeUndefined();
    expect(await main(["doctor"])).toBe(0);
  });

  it("toolchain_skew for @astrojs/cloudflare: says to run cloudhal upgrade, not cf migrate", async () => {
    const dir = await cleanProject();
    await installPackage(dir, { name: "@astrojs/cloudflare", version: "15.0.0" });
    await installPackage(dir, {
      name: "@cloudhal/astro-renderer",
      version: "0.18.0",
      peerDependencies: { astro: "^7.4.0", "@astrojs/cloudflare": "^14.3.0" },
    });
    const advice = "For @astrojs/cloudflare, run `cloudhal upgrade`; do not run `cf migrate`";
    expect(find(await doctor({ projectDir: dir }), "toolchain_skew")?.message).toContain(advice);
    // another package out of range: no word about the adapter
    await installPackage(dir, { name: "@astrojs/cloudflare", version: "14.4.11" });
    await installPackage(dir, { name: "astro", version: "6.9.0" });
    const other = find(await doctor({ projectDir: dir }), "toolchain_skew")?.message;
    expect(other).toContain("astro 6.9.0 is not ^7.4.0");
    expect(other).not.toContain("cf migrate");
  });

  it("toolchain_skew: the renderer of this repository takes adapter 14 and 15, and no other (RFC-0062)", async () => {
    const renderer = path.join(import.meta.dirname, "../../astro-renderer/package.json");
    const { peerDependencies } = JSON.parse(await readFile(renderer, "utf8"));
    const dir = await cleanProject();
    await installPackage(dir, {
      name: "@cloudhal/astro-renderer",
      version: "99.0.0",
      peerDependencies: { "@astrojs/cloudflare": peerDependencies["@astrojs/cloudflare"] },
    });
    const skew = async (version: string) => {
      await installPackage(dir, { name: "@astrojs/cloudflare", version });
      return find(await doctor({ projectDir: dir }), "toolchain_skew")?.message;
    };
    for (const version of ["14.3.0", "14.4.11", "15.0.0", "15.2.1"])
      expect(await skew(version), version).toBeUndefined();
    for (const version of ["14.2.9", "16.0.0"])
      expect(await skew(version), version).toContain("run `cloudhal upgrade`; do not run");
  });

  it("toolchain_skew: a package not installed is skipped", async () => {
    const dir = await cleanProject();
    await installPackage(dir, {
      name: "@astrojs/cloudflare",
      version: "14.4.9",
      peerDependencies: { astro: "^7.4.0", wrangler: "^4.125.0" },
    });
    expect(find(await doctor({ projectDir: dir }), "toolchain_skew")).toBeUndefined();
  });

  it("cli_behind (warn): a newer release skips the platform checks, and --fix writes nothing", async () => {
    const dir = await cleanProject();
    await writeFile(
      path.join(dir, MANIFEST_FILE),
      `${JSON.stringify({ schemaVersion: 1, starter: { name: "blog", version: "99.0.0" } })}\n`,
    );
    await withOldRoute(dir);
    await append(dir, PAGE, "\n<!-- edited -->\n");
    await rm(path.join(dir, "CLAUDE.md"));
    const r = await doctor({ projectDir: dir, fix: true });
    expect(codes(r)).toEqual(["cli_behind"]);
    expect(find(r, "cli_behind")?.message).toContain("99.0.0");
    expect(r.fixed).toEqual([]);
    expect(r.manual.join("\n")).toMatch(/newer than this CLI/);
  });

  it("block_name_shadows_primitive (warn): a theme block named like a lowercased primitive", async () => {
    // Written before any doctor run: Node caches a src/blocks.ts it imported once.
    const dir = await starterCopy();
    const blocks = path.join(dir, "src/blocks.ts");
    const starter = await readFile(blocks, "utf8");
    await writeFile(blocks, starter.replace('name: "testimonial"', 'name: "quote"'));
    const r = await doctor({ projectDir: dir });
    expect(find(r, "block_name_shadows_primitive")).toMatchObject({
      level: "warn",
      paths: ["src/blocks.ts"],
      message: expect.stringContaining("quote beside Quote"),
    });
    expect(r.ok).toBe(true);
    // A file that does not load is deploy's and dev's to name, not doctor's.
    const broken = await starterCopy();
    await writeFile(path.join(broken, "src/blocks.ts"), "export const blockTypes = ;\n");
    expect(
      find(await doctor({ projectDir: broken }), "block_name_shadows_primitive"),
    ).toBeUndefined();
  });

  it("skills_dir (info): a skills/ folder", async () => {
    const dir = await cleanProject();
    await mkdir(path.join(dir, "skills/x"), { recursive: true });
    const r = await doctor({ projectDir: dir });
    expect(find(r, "skills_dir")).toMatchObject({ level: "info", paths: ["skills/"] });
    expect(r.ok).toBe(true);
  });
});

describe("cloudhal doctor --fix", () => {
  it("writes only the allowed files, and a second run writes nothing", async () => {
    const dir = await starterCopy();
    await rm(path.join(dir, SITE_CSS));
    const global = path.join(dir, GLOBAL_CSS);
    // a released copy without the import (the thin starter's global.css ships with the next release)
    const released = await readFile(RELEASED_GLOBAL_CSS, "utf8");
    const current = `${released}${SITE_CSS_IMPORT_BLOCK}`;
    await writeFile(global, released);
    await writeFile(path.join(dir, "AGENTS.md"), "# Mine\n");
    const before = await snapshotFiles(dir);
    const r = await doctor({ projectDir: dir, fix: true });
    const allowed = [
      ".agents/skills/cloudhal-site-upgrade/SKILL.md",
      ".agents/skills/cloudhal-theme-block/SKILL.md",
      ".claude/skills/cloudhal-site-upgrade/SKILL.md",
      ".claude/skills/cloudhal-theme-block/SKILL.md",
      "AGENTS.md",
      "CLAUDE.md",
      MANIFEST_FILE,
      GLOBAL_CSS,
      SITE_CSS,
    ].sort();
    expect(r.fixed).toEqual(allowed);
    expect(changedPaths(before, await snapshotFiles(dir))).toEqual(allowed);
    expect((await readFile(path.join(dir, "AGENTS.md"), "utf8")).startsWith("# Mine\n\n")).toBe(
      true,
    );
    expect(await readFile(global, "utf8")).toBe(current);
    expect(await readFile(path.join(dir, SITE_CSS), "utf8")).toBe("");
    expect(r.manual).toEqual([]);

    const after = await snapshotFiles(dir);
    const again = await doctor({ projectDir: dir, fix: true });
    expect(again.fixed).toEqual([]);
    expect(changedPaths(after, await snapshotFiles(dir))).toEqual([]);
  });

  it("adds the site.css import only to an unedited global.css, else names the line", async () => {
    const dir = await cleanProject();
    const global = path.join(dir, GLOBAL_CSS);
    const released = await readFile(RELEASED_GLOBAL_CSS, "utf8");
    const current = `${released}${SITE_CSS_IMPORT_BLOCK}`;
    // a released copy with CRLF line endings: the import is added in CRLF
    await writeFile(global, released.replaceAll("\n", "\r\n"));
    expect((await doctor({ projectDir: dir, fix: true })).fixed).toEqual([GLOBAL_CSS]);
    expect(await readFile(global, "utf8")).toBe(current.replaceAll("\n", "\r\n"));
    // an edited copy is left as it is
    const mine = `${released}\n/* mine */\n`;
    await writeFile(global, mine);
    const r = await doctor({ projectDir: dir, fix: true });
    expect(r.fixed).toEqual([]);
    expect(await readFile(global, "utf8")).toBe(mine);
    expect(r.manual).toEqual([
      `${GLOBAL_CSS} is edited, so it was left as it is: add this line at its end: ${SITE_CSS_IMPORT}`,
    ]);
    expect(find(r, "platform_edited")?.paths).toContain(GLOBAL_CSS);
    // the released copy plus only the import counts as unedited
    await writeFile(global, current);
    const others = UNRELEASED.filter((p) => p !== GLOBAL_CSS);
    expect(edited(await doctor({ projectDir: dir }))).toEqual(others);
  });

  it("never reads or writes .cloudhal/", async () => {
    const dir = await starterCopy();
    await mkdir(path.join(dir, ".cloudhal/skills"), { recursive: true });
    await writeFile(path.join(dir, ".cloudhal/AGENTS.md"), "data\n");
    await doctor({ projectDir: dir, fix: true });
    expect(await readFile(path.join(dir, ".cloudhal/AGENTS.md"), "utf8")).toBe("data\n");
    expect(await readFile(path.join(dir, ".cloudhal/local.db"), "utf8")).toBe("x");
  });
});

describe("cloudhal doctor --json", () => {
  it("prints the documented shape: fixed keys, sorted; --json and --fix are doctor's", async () => {
    const dir = await cleanProject();
    await withOldRoute(dir);
    await append(dir, PAGE, "\n<!-- mine -->\n");
    await mkdir(path.join(dir, "skills"));
    vi.spyOn(process, "cwd").mockReturnValue(dir);
    let out = "";
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      out += String(chunk);
      return true;
    });
    expect(await main(["doctor", "--json"])).toBe(0);
    const r = JSON.parse(out) as DoctorReport;
    expect(Object.keys(r)).toEqual([
      "schemaVersion",
      "cli",
      "starter",
      "ok",
      "findings",
      "fixed",
      "manual",
    ]);
    expect(Object.keys(r.starter)).toEqual(["name", "version", "from"]);
    for (const f of r.findings) {
      expect(Object.keys(f)).toEqual(["code", "level", "message", "paths", "hooks", "packages"]);
      expect(f.paths).toEqual([...f.paths].sort());
    }
    const levels = r.findings.map((f) => ["error", "warn", "info"].indexOf(f.level));
    expect(levels).toEqual([...levels].sort());
    expect(codes(r)).toEqual(expect.arrayContaining(["platform_edited", "skills_dir"]));
    expect(r).toEqual(JSON.parse(JSON.stringify(await doctor({ projectDir: dir }))));
    await expect(main(["info", "--fix"])).rejects.toThrow(
      "cloudhal info does not take --fix (only cloudhal doctor does)",
    );
    await expect(main(["doctor", "--no-doctor"])).rejects.toThrow(
      "cloudhal doctor does not take --no-doctor (only cloudhal deploy does)",
    );
  });
});
