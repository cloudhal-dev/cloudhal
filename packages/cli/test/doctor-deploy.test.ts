/**
 * RFC-0049 phase C's deploy side: the `cloudhal deploy` pre-check (doctor first; it stops only on
 * `toolchain_skew`, and never with `--release`; `--no-doctor` is deploy's flag) and the theme-check
 * messages of `deploy --release` (same refusal; a changed file that is an older release's copy
 * names that release and suggests `cloudhal deploy`, an edited platform file names its hook).
 */
import { cp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli.ts";
import { deployPrecheck, precheckDecision } from "../src/commands/deploy/doctor-precheck.ts";
import { checkTheme } from "../src/commands/deploy/release/checks.ts";
import { ReleaseDeployError } from "../src/commands/deploy/release/errors.ts";
import {
  cliStarter,
  listDifferences,
  themeDifferences,
} from "../src/commands/deploy/release/theme-check.ts";
import { olderLayoutSigns, themeNotes } from "../src/commands/deploy/release/theme-notes.ts";
import type { DoctorReport } from "../src/commands/doctor.ts";
import type { DoctorFinding } from "../src/project-guide/doctor-checks.ts";
import { hookFor } from "../src/project-guide/starter-index.ts";
import {
  cleanProject,
  installPackage,
  PAGE,
  PAGE_HOOK,
  withOldRoute,
} from "./fixtures/doctor-project.ts";
import { cleanup, tmp } from "./fixtures/release-deploy.ts";

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

const finding = (code: DoctorFinding["code"], level: DoctorFinding["level"]): DoctorFinding => ({
  code,
  level,
  message: `${code} happened`,
  paths: [],
  hooks: [],
  packages: [],
});

const report = (...findings: DoctorFinding[]): DoctorReport => ({
  schemaVersion: 1,
  cli: { version: "0.13.0" },
  starter: { name: "blog", version: null, from: "unknown" },
  ok: !findings.some((f) => f.level === "error"),
  findings,
  fixed: [],
  manual: [],
});

describe("the deploy pre-check", () => {
  it("stops only on toolchain_skew, and never with --release", () => {
    const skew = finding("toolchain_skew", "error");
    const warnings = [
      finding("manifest_missing", "warn"),
      finding("platform_edited", "warn"),
      finding("agent_files_stale", "warn"),
      finding("cli_behind", "warn"),
      finding("platform_mixed", "info"),
      finding("skills_dir", "info"),
    ];
    expect(precheckDecision(report(), false)).toEqual({
      lines: ["cloudhal doctor: no findings"],
      stop: false,
    });
    const advice = precheckDecision(report(...warnings), false);
    expect(advice.stop).toBe(false);
    for (const w of warnings) expect(advice.lines).toContain(`${w.level} ${w.code}: ${w.message}`);

    const stopped = precheckDecision(report(skew, ...warnings), false);
    expect(stopped.stop).toBe(true);
    expect(stopped.lines.at(-1)).toMatch(/^deploy stopped: .* --no-doctor/);
    const release = precheckDecision(report(skew, ...warnings), true);
    expect(release.stop).toBe(false);
    expect(release.lines).toContain("error toolchain_skew: toolchain_skew happened");
    expect(release.lines.at(-1)).toMatch(/--release builds nothing/);
  });

  it("runs doctor on the project: a peer-range violation stops a build deploy, not a --release one", async () => {
    const dir = await cleanProject();
    await installPackage(dir, { name: "astro", version: "6.9.0" });
    await installPackage(dir, {
      name: "@cloudhal/cli",
      version: "0.12.0",
      peerDependencies: { astro: "^7.4.0" },
    });
    const lines: string[] = [];
    const log = (l: string) => lines.push(l);
    await expect(deployPrecheck(dir, { release: false, log })).rejects.toThrow(/^toolchain_skew/);
    expect(lines.join("\n")).toContain("astro 6.9.0: @cloudhal/cli@0.12.0 needs ^7.4.0");
    expect((await deployPrecheck(dir, { release: true, log })).stop).toBe(false);
    await installPackage(dir, { name: "astro", version: "7.4.13" });
    expect((await deployPrecheck(dir, { release: false, log })).stop).toBe(false);
  });

  it("--no-doctor belongs to deploy, and deploy's flag errors come first", async () => {
    await expect(main(["deploy", "--plan", "pro", "--no-doctor"])).rejects.toThrow(
      '--plan must be free or paid (got "pro")',
    );
    await expect(main(["info", "--no-doctor"])).rejects.toThrow(
      "cloudhal info does not take --no-doctor (only cloudhal deploy does)",
    );
  });
});

describe("the theme check's messages", () => {
  /** A platform file the starter ships (its layout is the package's `KitLayout` since RFC-0050). */
  const GLOBAL_CSS = "src/styles/global.css";
  let starter: Awaited<ReturnType<typeof cliStarter>>;
  beforeAll(async () => {
    starter = await cliStarter();
  });

  /** A copy of the starter as the theme check compares it (its own pnpm-workspace.yaml). */
  async function copy(): Promise<string> {
    const dir = path.join(tmp("theme-notes-"), "site");
    await cp(starter.dir, dir, { recursive: true, filter: starter.keep });
    await writeFile(path.join(dir, "pnpm-workspace.yaml"), "packages: []\n");
    await writeFile(path.join(dir, "cloudhal.json"), "{}\n");
    return dir;
  }

  it("names the older release of a released copy and the hook of an edited platform file", async () => {
    const dir = await copy();
    await withOldRoute(dir);
    const css = path.join(dir, GLOBAL_CSS);
    await writeFile(css, `${await readFile(css, "utf8")}\n/* patched */\n`);
    await writeFile(path.join(dir, "src/pages/about.astro"), "<h1>About</h1>\n");
    const diffs = await themeDifferences(dir, starter);
    const notes = await themeNotes(dir, diffs);
    expect(notes.get(PAGE)).toEqual({ release: "0.3.10" });
    expect(notes.get(GLOBAL_CSS)).toEqual({ hook: hookFor(GLOBAL_CSS) });
    expect(notes.has("src/pages/about.astro")).toBe(false);
    const listed = listDifferences(diffs, false, notes).split("\n");
    expect(listed).toContain(
      `  added: ${PAGE} (the copy released with 0.3.10: \`cloudhal deploy\` builds it as it is)`,
    );
    expect(listed).toContain(
      `  changed: ${GLOBAL_CSS} (edited platform file; use instead: ${hookFor(GLOBAL_CSS)})`,
    );
    expect(listed).toContain("  added: src/pages/about.astro");
    // without notes the lines are as before
    expect(listDifferences(diffs)).toContain(`  added: ${PAGE}\n`);
    // the thin starter ships no route: the project has the older release layout
    expect(olderLayoutSigns(diffs, notes)).toEqual([PAGE]);
  });

  it("refuses exactly as before, with the notes and the advice in the message", async () => {
    const dir = await copy();
    // the starter as `cloudhal init` copies it deploys with --release
    expect(await checkTheme(dir, false, () => {})).toEqual([]);
    await withOldRoute(dir);
    const err = await checkTheme(dir, false, () => {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ReleaseDeployError);
    expect((err as ReleaseDeployError).code).toBe("theme-differs");
    const message = (err as ReleaseDeployError).message;
    expect(message).toContain("(the copy released with 0.3.10:");
    expect(message).toContain("copies an older release shipped (0.3.10), not edits");
    expect(message).toContain("Run `cloudhal deploy` without --release");
    expect(message).toContain("--discard-local-theme");
    expect(message).toContain(
      `This project has the older release layout: it keeps its own copies of the routes, layout and platform stylesheets (\`${PAGE}\`) that this CLI's theme takes from @cloudhal/astro-renderer (the thin layout, RFC-0050). Deploy it as it is with \`cloudhal deploy\` (without --release), or move it to the thin layout: run \`cloudhal upgrade\`, the install it prints, then \`cloudhal upgrade --files\` (\`--dry-run\` shows the plan first).`,
    );

    // an edited copy names its hook and gets no older-release advice
    await writeFile(path.join(dir, PAGE), "<!-- mine -->\n");
    const edited = (await checkTheme(dir, false, () => {}).catch((e: unknown) => e)) as Error;
    expect(edited.message).toContain(`(edited platform file; use instead: ${PAGE_HOOK})`);
    expect(edited.message).not.toContain("older release shipped");
    expect(edited.message).toContain("older release layout");

    // --discard-local-theme still deploys the official theme, listing the notes
    const logged: string[] = [];
    expect(await checkTheme(dir, true, (l) => logged.push(l))).toHaveLength(1);
    expect(logged.join("\n")).toContain(PAGE_HOOK);
  });
});
