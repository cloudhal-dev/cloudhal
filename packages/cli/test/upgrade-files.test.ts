/**
 * `cloudhal upgrade --files` (RFC-0050 §8, phase E) on temp projects of the older release layout,
 * without building them (`upgrade-files-build.test.ts` builds two):
 * - each frozen release copy (`fixtures/theme-v*`) migrates: the route unit, the endpoints, the
 *   middleware and the package CSS go, `kit` is added, the short `global.css` is the thin
 *   starter's, and `doctor` and `info` then report a thin project;
 * - an edited route keeps the whole unit and kit mode off, with `.cloudhal-new` copies and the
 *   hook (`overlaysHeader` for the custom-hero patch); an edited endpoint keeps its switch off; an
 *   edited platform stylesheet stays, imported by the new `global.css`; a file that stays and
 *   imports a unit file keeps the unit;
 * - no user-zone file is ever written; `--dry-run` writes nothing; outside git each file is backed
 *   up first; a dirty path, another installed CLI or a renderer without the kit refuse.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  filePattern as kitFilePattern,
  normalisePattern as kitNormalise,
} from "../../astro-renderer/src/integration/kit.ts";
import { main } from "../src/cli.ts";
import { doctor } from "../src/commands/doctor.ts";
import { info } from "../src/commands/info.ts";
import { describeUpgradeFiles, upgradeFiles } from "../src/commands/upgrade-files.ts";
import {
  ALL_ROUTES,
  COMMENTS_LINE,
  configState,
  kitLines,
  withKit,
} from "../src/project-guide/files-config.ts";
import { featureImports, thinGlobalCss } from "../src/project-guide/files-css.ts";
import {
  referencedTargets,
  resolveSpecifier,
  specifiersEnding,
} from "../src/project-guide/files-imports.ts";
import { ROUTE_UNIT, THEME_CSS } from "../src/project-guide/files-layout.ts";
import { filePattern, normalisePattern } from "../src/project-guide/files-routes.ts";
import { contentHash, releasesOf } from "../src/project-guide/starter-index.ts";
import {
  changedPaths,
  installPackage,
  STARTER,
  snapshotFiles,
  unreleasedPlatform,
} from "./fixtures/doctor-project.ts";
import {
  append,
  FROZEN,
  frozenSrc,
  oldProject,
  releasedConfig,
  userFiles,
} from "./fixtures/old-layout.ts";
import { cleanup } from "./fixtures/release-deploy.ts";

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

const ROUTE = "src/pages/[...path].astro";
const UNRELEASED = unreleasedPlatform();
const read = (dir: string, rel: string) => readFile(path.join(dir, rel), "utf8");
const starterText = (rel: string) => readFile(path.join(STARTER, rel), "utf8");
const enc = (t: string) => new TextEncoder().encode(t);

describe("the pieces", () => {
  it("adds kit to the released config exactly as the thin starter has it", async () => {
    const released = await releasedConfig();
    expect(releasesOf("astro.config.mjs", enc(released)).length).toBeGreaterThan(30);
    const isReleased = (t: string) => releasesOf("astro.config.mjs", enc(t)).length > 0;
    expect(withKit(released, ALL_ROUTES)).toBe(await starterText("astro.config.mjs"));
    expect(configState(released, isReleased)).toEqual({ kind: "patchable" });
    expect(configState(await starterText("astro.config.mjs"), isReleased)).toEqual({
      kind: "kit",
      routes: ALL_ROUTES,
    });
    const someOff = withKit(released, { ...ALL_ROUTES, rss: false });
    expect(someOff).toContain("kit: { routes: { rss: false, llms: true,");
    expect(configState(someOff, isReleased)).toEqual({
      kind: "kit",
      routes: { ...ALL_ROUTES, rss: false },
    });
    // an edited config with the comments line once is patched; one without it is not
    const edited = released.replace("session: false,", "session: false, // mine");
    expect(configState(edited, isReleased)).toEqual({ kind: "patchable" });
    expect(configState(edited.replace(COMMENTS_LINE, ""), isReleased)).toMatchObject({
      kind: "unpatchable",
    });
    expect(configState(`${edited}// kit: { routes: {} }\n`, isReleased)).toEqual({
      kind: "kit-own",
    });
    // CRLF stays CRLF
    expect(withKit(released.replaceAll("\n", "\r\n"), ALL_ROUTES)).toBe(
      (await starterText("astro.config.mjs")).replaceAll("\n", "\r\n"),
    );
    expect(kitLines(ALL_ROUTES)).not.toContain("false");
  });

  it("writes the thin starter's global.css, keeping edited package stylesheets in order", async () => {
    const all = { fonts: true, fallbacks: true, site: true };
    expect(thinGlobalCss({ ...all, features: THEME_CSS })).toBe(
      await starterText("src/styles/global.css"),
    );
    const order = featureImports(
      await readFile(path.join(frozenSrc("0.8.0"), "styles/global.css"), "utf8"),
    );
    expect(order.slice(0, 3)).toEqual([
      "src/styles/features/tokens.css",
      "src/styles/features/prose.css",
      "src/styles/features/blocks.css",
    ]);
    const kept = thinGlobalCss({
      ...all,
      site: false,
      features: [
        "src/styles/features/tokens.css",
        "src/styles/features/prose.css",
        "src/styles/features/chrome.css",
      ],
    });
    const lines = kept.split("\n");
    const at = (l: string) => lines.indexOf(l);
    expect(at('@import "./features/tokens.css";')).toBe(
      at('@import "@cloudhal/astro-renderer/styles/tokens.css";') + 2,
    );
    expect(at('@import "./features/chrome.css";')).toBeGreaterThan(
      at('@import "./features/prose.css";'),
    );
    expect(kept).not.toContain("site.css");
    // a starter before 0.3.8 has no font-fallbacks.css
    expect(thinGlobalCss({ ...all, fallbacks: false, features: [] })).not.toContain(
      "font-fallbacks",
    );
  });

  it("finds imports by quoted specifier, relative, root-relative or aliased", () => {
    const targets = [
      "src/layouts/Base.astro",
      "src/middleware.ts",
      "src/styles/features/chrome.css",
    ];
    const page = 'import Base from "../layouts/Base.astro";\n';
    expect(referencedTargets("src/pages/about.astro", page, targets)).toEqual([targets[0]]);
    expect(referencedTargets("src/x.ts", "import('/src/layouts/Base.astro')", targets)).toEqual([
      targets[0],
    ]);
    expect(referencedTargets("src/x.ts", 'export * from "@/middleware";', targets)).toEqual([
      targets[1],
    ]);
    expect(
      referencedTargets("src/styles/site.css", '@import "./features/chrome.css";', targets),
    ).toEqual([targets[2]]);
    // a mention that is no specifier, or names another file of that name, is none
    expect(referencedTargets("src/a.md", "see `src/layouts/Base.astro`", targets)).toEqual([]);
    expect(referencedTargets("src/pages/a.astro", '"./layouts/Base.astro"', targets)).toEqual([]);
    expect(resolveSpecifier("src/pages/a/b.astro", "../../layouts/Base.astro")).toBe(
      "src/layouts/Base.astro",
    );
    // linear on a long adversarial input: many names, no closing quote
    const long = `"${"Base.astro".repeat(10_000)}`;
    const t0 = performance.now();
    expect(specifiersEnding(long, "Base.astro")).toEqual([]);
    expect(performance.now() - t0).toBeLessThan(2000);
  });

  it("route patterns are kit mode's", () => {
    for (const f of [
      "[...path].astro",
      "[...slug].astro",
      "[...path]/rss.xml.ts",
      "rss.xml.ts",
      "index.astro",
      "blog/[id].md",
      "_hidden.astro",
      "types.d.ts",
    ]) {
      expect(filePattern(`src/pages/${f}`)).toBe(kitFilePattern(f));
      const p = kitFilePattern(f);
      if (p) expect(normalisePattern(p)).toBe(kitNormalise(p));
    }
  });
});

/** The owner's flow up to this step: `doctor --fix` gave the project site.css and its import. */
async function fixedProject(version: string): Promise<string> {
  const dir = await oldProject(version);
  await doctor({ projectDir: dir, fix: true });
  return dir;
}

describe.each(FROZEN)("a project copied at %s", (version) => {
  it("migrates: unit, endpoints, middleware and package CSS out, kit in; no user file written", async () => {
    const dir = await fixedProject(version);
    const users = await userFiles(dir);
    const before = await snapshotFiles(dir);

    const dry = await upgradeFiles({ projectDir: dir, dryRun: true });
    expect(await snapshotFiles(dir)).toEqual(before);
    expect(dry).toMatchObject({
      dryRun: true,
      git: "none",
      unit: { state: "migrate", why: [] },
      kit: { state: "add", routes: ALL_ROUTES },
      css: "migrate",
      write: ["astro.config.mjs", "src/styles/global.css"],
      copies: [],
      kept: [],
    });
    expect(dry.remove).toEqual(expect.arrayContaining([...ROUTE_UNIT, "src/middleware.ts"]));
    expect(dry.remove).toHaveLength(32); // 6 unit + 8 endpoints + middleware + 17 stylesheets
    expect(dry.snippets.theme).toContain("templates: { entry: Article, breadcrumbs: Breadcrumbs,");
    expect(dry.snippets.kit).toBeUndefined();

    const r = await upgradeFiles({ projectDir: dir });
    expect({ ...r, dryRun: true, guide: dry.guide }).toEqual(dry);
    const after = await snapshotFiles(dir);
    expect(changedPaths(before, after)).toEqual(
      [...r.remove, ...r.write, ...r.backups, ...r.guide].sort(),
    );
    for (const p of r.remove) expect(after.get(`${p}.cloudhal-old`)).toBe(before.get(p));
    expect(await userFiles(dir)).toEqual(users);
    expect(await read(dir, "astro.config.mjs")).toBe(await starterText("astro.config.mjs"));
    expect(await read(dir, "src/styles/global.css")).toBe(
      await starterText("src/styles/global.css"),
    );
    expect(existsSync(path.join(dir, "src/pages"))).toBe(true); // backups left in it
    expect(existsSync(path.join(dir, "src/layouts/Base.astro"))).toBe(false);

    // doctor and info see a thin project: only this checkout's unreleased files, no error
    const d = await doctor({ projectDir: dir });
    expect(d.ok).toBe(true);
    const edited = d.findings.find((f) => f.code === "platform_edited")?.paths ?? [];
    expect(edited.filter((p) => !UNRELEASED.includes(p))).toEqual([]);
    expect(d.findings.map((f) => f.code)).not.toContain("agent_files_stale");
    const i = await info({ projectDir: dir });
    expect(i.editedPlatform.map((e) => e.path).filter((p) => !UNRELEASED.includes(p))).toEqual([]);

    // a second run has nothing left to move
    const again = await upgradeFiles({ projectDir: dir, dryRun: true });
    expect(again).toMatchObject({
      unit: { state: "absent" },
      kit: { state: "on", routes: ALL_ROUTES },
      css: "done",
      remove: [],
      write: [],
    });
  });
});

describe("an edited project", () => {
  it("an edited route keeps the whole unit and kit mode off, naming overlaysHeader", async () => {
    const dir = await fixedProject("0.8.0");
    // the custom-hero patch of a real site: the header laid over the theme's own hero block
    const route = await read(dir, ROUTE);
    await writeFile(
      path.join(dir, ROUTE),
      route.replace("---\n", "---\n// patched: our promo-hero counts as a hero (resolveChrome)\n"),
    );
    const users = await userFiles(dir);
    const before = await snapshotFiles(dir);
    const r = await upgradeFiles({ projectDir: dir });
    expect(r).toMatchObject({
      unit: { state: "keep", why: [`edited: ${ROUTE}`] },
      kit: { state: "off", routes: ALL_ROUTES },
      css: "skip",
      remove: [],
      write: [],
      copies: ["astro.config.mjs.cloudhal-new", "src/styles/global.css.cloudhal-new"],
      backups: [],
    });
    expect(r.kept.map((k) => k.path)).toEqual([...ROUTE_UNIT].sort());
    expect(r.kept.find((k) => k.path === ROUTE)?.hook).toContain("`overlaysHeader`");
    expect(r.kept.filter((k) => k.hook).map((k) => k.path)).toEqual([ROUTE]);
    const after = await snapshotFiles(dir);
    expect(changedPaths(before, after)).toEqual([...r.copies, ...r.guide].sort());
    expect(await userFiles(dir)).toEqual(users);
    expect(await read(dir, "astro.config.mjs.cloudhal-new")).toBe(
      await starterText("astro.config.mjs"),
    );
    expect(await read(dir, "src/styles/global.css.cloudhal-new")).toBe(
      await starterText("src/styles/global.css"),
    );
    const text = describeUpgradeFiles(r).join("\n");
    expect(text).toContain("route unit: stays, and kit mode stays off");
    expect(text).toContain("defineTheme({");
  });

  it("an edited endpoint keeps its switch off; edited stylesheets stay, imported in order", async () => {
    const dir = await fixedProject("0.8.0");
    await append(dir, "src/pages/rss.xml.ts", "// mine\n");
    await append(dir, "src/styles/features/tokens.css", ".mine { color: red }\n");
    await append(dir, "src/styles/features/chrome.css", ".mine { color: red }\n");
    const r = await upgradeFiles({ projectDir: dir });
    expect(r.kit).toEqual({ state: "add", routes: { ...ALL_ROUTES, rss: false } });
    expect(r.kept.map((k) => k.path)).toEqual([
      "src/pages/[...path]/rss.xml.ts",
      "src/pages/rss.xml.ts",
      "src/styles/features/chrome.css",
      "src/styles/features/tokens.css",
    ]);
    expect(r.remove).not.toContain("src/pages/[...path]/rss.xml.ts");
    expect(r.remove).toContain("src/pages/llms.txt.ts");
    expect(await read(dir, "astro.config.mjs")).toContain("rss: false, llms: true");
    const global = await read(dir, "src/styles/global.css");
    expect(global).toContain(
      '@import "@cloudhal/astro-renderer/styles/tokens.css";\n/* Kept by `cloudhal upgrade --files`',
    );
    expect(global.indexOf('"./features/chrome.css"')).toBeGreaterThan(
      global.indexOf('"./features/search.css"'),
    );
    expect(global.indexOf('"./features/chrome.css"')).toBeLessThan(global.indexOf('"./site.css"'));
  });

  it("a file that stays and imports a unit file keeps the unit; one importing a stylesheet keeps it", async () => {
    const dir = await fixedProject("0.8.0");
    await writeFile(
      path.join(dir, "src/pages/about.astro"),
      '---\nimport Base from "../layouts/Base.astro";\n---\n<Base><h1>About</h1></Base>\n',
    );
    const r = await upgradeFiles({ projectDir: dir, dryRun: true });
    expect(r.unit).toEqual({
      state: "keep",
      why: ["src/layouts/Base.astro is imported by src/pages/about.astro"],
    });
    expect(r.remove).toEqual([]);
    await rm(path.join(dir, "src/pages/about.astro"));
    await append(dir, "src/styles/site.css", '@import "./features/carousel.css";\n');
    const s = await upgradeFiles({ projectDir: dir, dryRun: true });
    expect(s.unit.state).toBe("migrate");
    expect(s.remove).not.toContain("src/styles/features/carousel.css");
    expect(s.kept).toEqual([
      {
        path: "src/styles/features/carousel.css",
        why: "imported by src/styles/site.css",
        hook: "",
      },
    ]);
  });
});

/** Runs git in `dir` (a fixed identity, no signing). */
const git = (dir: string, ...args: string[]) =>
  execFileSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args],
    {
      cwd: dir,
      stdio: "pipe",
    },
  ).toString();

describe("preconditions", () => {
  it("in git: no backups on clean paths, a refusal on a dirty one (also with --dry-run)", async () => {
    const dir = await fixedProject("0.8.0");
    git(dir, "init", "-q");
    git(dir, "add", "-A");
    git(dir, "rm", "-q", "--cached", "src/layouts/Base.astro");
    git(dir, "commit", "-q", "-m", "site");
    await expect(upgradeFiles({ projectDir: dir, dryRun: true })).rejects.toThrow(
      /upgrade --files refused \(paths_dirty\): .*src\/layouts\/Base\.astro/,
    );
    git(dir, "add", "src/layouts/Base.astro");
    git(dir, "commit", "-q", "-m", "base");
    const r = await upgradeFiles({ projectDir: dir });
    expect(r.git).toBe("git");
    expect(r.backups).toEqual([]);
    expect(git(dir, "status", "--porcelain", "--", "src/layouts")).toBe(
      " D src/layouts/Base.astro\n",
    );
  });

  it("outside git, refuses when a backup exists already", async () => {
    const dir = await fixedProject("0.8.0");
    await writeFile(path.join(dir, "src/middleware.ts.cloudhal-old"), "x");
    await expect(upgradeFiles({ projectDir: dir })).rejects.toMatchObject({
      code: "backup_exists",
    });
  });

  it("refuses another installed CLI, a renderer without the kit, and --to with --files", async () => {
    const dir = await fixedProject("0.8.0");
    await expect(upgradeFiles({ projectDir: dir, cliVersion: "9.9.9" })).rejects.toMatchObject({
      code: "installed_cli_mismatch",
    });
    await rm(path.join(dir, "node_modules"));
    await mkdir(path.join(dir, "node_modules"));
    const cli = JSON.parse(
      await readFile(path.join(STARTER, "node_modules/@cloudhal/cli/package.json"), "utf8"),
    );
    await installPackage(dir, { name: "@cloudhal/cli", version: cli.version });
    await installPackage(dir, { name: "@cloudhal/astro-renderer", version: cli.version });
    await expect(upgradeFiles({ projectDir: dir })).rejects.toMatchObject({
      code: "kit_unavailable",
    });
    await rm(path.join(dir, "node_modules"), { recursive: true });
    await symlink(path.join(STARTER, "node_modules"), path.join(dir, "node_modules"), "dir");
    vi.spyOn(process, "cwd").mockReturnValue(dir);
    await expect(main(["upgrade", "--files", "--to", "0.13.0"])).rejects.toThrow(
      "upgrade --files refused (files_with_to)",
    );
    await expect(main(["doctor", "--files"])).rejects.toThrow("only cloudhal upgrade does");
  });

  it("prints the dry-run plan through the CLI", async () => {
    const dir = await fixedProject("0.3.10");
    vi.spyOn(process, "cwd").mockReturnValue(dir);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await main(["upgrade", "--files", "--dry-run"])).toBe(0);
    const text = log.mock.calls.map((c) => c.join(" ")).join("\n");
    expect(text).toContain("upgrade --files --dry-run · starter blog");
    expect(text).toContain("route unit: moves");
    expect(text).toContain("would back up 34 file(s) as <path>.cloudhal-old");
    expect(text).toContain("nothing written (--dry-run)");
    expect(contentHash(enc(await read(dir, ROUTE)))).toBeTruthy(); // still there
  });
});
