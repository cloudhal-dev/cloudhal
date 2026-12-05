/**
 * `cloudhal upgrade` (RFC-0049 §6, phase D) on temp copies of the blog starter: a project with
 * owner dependencies and scripts keeps them; `--to` re-runs the target CLI (the exact argv, through
 * an injected runner, no network); a downgrade is refused unless `--allow-downgrade`; `--dry-run`
 * writes nothing; a run updates the manifest and the agent files, never a platform file, and
 * prints the install and doctor commands; the upgrade skill's steps run end to end.
 */
import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli.ts";
import { doctor } from "../src/commands/doctor.ts";
import { info } from "../src/commands/info.ts";
import {
  describeUpgrade,
  type UpgradeOptions,
  type UpgradeReport,
  upgrade,
} from "../src/commands/upgrade.ts";
import { RULES_BEGIN, RULES_END } from "../src/project-guide/agent-rules.ts";
import { MANIFEST_FILE } from "../src/project-guide/guide-files.ts";
import { skillMarkdown } from "../src/project-guide/skills-text.ts";
import { zoneOf } from "../src/project-guide/starter-index.ts";
import { changedPaths, cleanProject, snapshotFiles } from "./fixtures/doctor-project.ts";
import { cleanup } from "./fixtures/release-deploy.ts";

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

const NEXT = "0.13.0";
// The next release's specs. Each differs from the starter's own (wrangler a future 4.x), so a
// Dependabot bump of the starter never makes one equal by accident.
const SPECS = {
  "@cloudhal/astro-renderer": NEXT,
  "@cloudhal/cli": NEXT,
  "@cloudhal/cloudflare": NEXT,
  "@cloudhal/core-ts": NEXT,
  astro: "7.5.0",
  "@astrojs/cloudflare": "14.5.0",
  wrangler: "^4.999.0",
  tailwindcss: "^4.4.0",
  "@tailwindcss/vite": "^4.4.0",
  "better-sqlite3": "13.3.0",
};

const readJson = async (dir: string, rel: string) =>
  JSON.parse(await readFile(path.join(dir, rel), "utf8")) as Record<string, unknown>;

async function writeJson(dir: string, rel: string, value: unknown): Promise<void> {
  await writeFile(path.join(dir, rel), `${JSON.stringify(value, null, 2)}\n`);
}

/** The 0.12.0 release's specs, as its published starter names them. */
const RELEASED: Record<string, string> = {
  astro: "7.4.13",
  "@astrojs/cloudflare": "14.4.9",
  tailwindcss: "^4.3.5",
  "@tailwindcss/vite": "^4.3.5",
  "better-sqlite3": "13.2.0",
};

/** `workspace:*` and `catalog:` as a project made by the 0.12.0 CLI has them. */
function released(deps: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, spec] of Object.entries(deps))
    out[name] = spec.startsWith("workspace:")
      ? "0.12.0"
      : spec === "catalog:"
        ? (RELEASED[name] as string)
        : spec;
  return out;
}

/** A clean project whose manifest says `from`, with owner dependencies and scripts added. */
async function project(from = "0.12.0"): Promise<string> {
  const dir = await cleanProject("upgrade-");
  await writeJson(dir, MANIFEST_FILE, {
    schemaVersion: 1,
    starter: { name: "blog", version: from },
  });
  const pkg = await readJson(dir, "package.json");
  pkg.scripts = { ...(pkg.scripts as object), lint: "biome check ." };
  pkg.dependencies = {
    ...released(pkg.dependencies as Record<string, string>),
    "date-fns": "^4.1.0",
  };
  pkg.devDependencies = {
    ...released(pkg.devDependencies as Record<string, string>),
    "@biomejs/biome": "2.6.9",
  };
  await writeJson(dir, "package.json", pkg);
  return dir;
}

const run = async (dir: string, o: Partial<UpgradeOptions> = {}): Promise<UpgradeReport> => {
  const r = await upgrade({
    projectDir: dir,
    cliVersion: NEXT,
    source: false,
    specs: SPECS,
    userAgent: "pnpm/12.10.1 node/v24",
    ...o,
  });
  if (r.kind !== "upgrade") throw new Error("expected a local upgrade");
  return r.report;
};

describe("cloudhal upgrade: a run", () => {
  it("moves the platform set, keeps owner dependencies and scripts, and writes no platform file", async () => {
    const dir = await project();
    const before = await snapshotFiles(dir);
    const pkgBefore = await readJson(dir, "package.json");
    const r = await run(dir);
    const pkg = await readJson(dir, "package.json");
    expect(pkg.scripts).toEqual(pkgBefore.scripts);
    expect(Object.keys(pkg)).toEqual(Object.keys(pkgBefore));
    const deps = pkg.dependencies as Record<string, string>;
    expect(deps["date-fns"]).toBe("^4.1.0");
    expect(deps.astro).toBe("7.5.0");
    expect(deps["@cloudhal/cli"]).toBe(NEXT);
    const dev = pkg.devDependencies as Record<string, string>;
    expect(dev).toMatchObject({ wrangler: "^4.999.0", "@cloudhal/cloudflare": NEXT });
    expect(dev["@biomejs/biome"]).toBe("2.6.9");
    expect((await readJson(dir, MANIFEST_FILE)).starter).toEqual({ name: "blog", version: NEXT });
    const changed = changedPaths(before, await snapshotFiles(dir));
    expect(changed).toEqual(["cloudhal.ownership.json", "package.json"]);
    expect(r.files).toEqual(changed);
    for (const p of changed) expect(zoneOf(p, "blog")).not.toBe("platform");
    expect(r.next).toEqual(["pnpm install", "npx cloudhal doctor"]);
    const text = describeUpgrade(r).join("\n");
    expect(text).toContain("  pnpm install\n  npx cloudhal doctor");
    expect(text).toContain("dependencies.astro");
    expect(text).toContain("7.4.13 → 7.5.0");
  });

  it("refreshes stale agent files, keeps owner text, and writes a missing manifest", async () => {
    const dir = await project();
    const agents = path.join(dir, "AGENTS.md");
    const block = await readFile(agents, "utf8");
    await writeFile(
      agents,
      `# My notes\nKeep it short.\n\n${RULES_BEGIN}\nold rules\n${RULES_END}\n`,
    );
    await rm(path.join(dir, ".claude/skills/cloudhal-site-upgrade"), { recursive: true });
    await rm(path.join(dir, MANIFEST_FILE));
    const r = await run(dir);
    expect(r.starter.from).toBeNull();
    expect(r.files).toEqual([
      ".claude/skills/cloudhal-site-upgrade/SKILL.md",
      "AGENTS.md",
      MANIFEST_FILE,
      "package.json",
    ]);
    expect(await readFile(agents, "utf8")).toBe(`# My notes\nKeep it short.\n\n${block}`);
    expect(await readJson(dir, MANIFEST_FILE)).toEqual({
      schemaVersion: 1,
      starter: { name: "blog", version: NEXT },
    });
    // a second run has nothing left to do
    const again = await run(dir);
    expect(again.files).toEqual([]);
    expect(again.dependencies).toEqual([]);
  });

  it("refuses broken AGENTS.md markers or an invalid manifest before writing anything", async () => {
    const dir = await project();
    await writeFile(path.join(dir, "AGENTS.md"), `${RULES_BEGIN}\n${RULES_BEGIN}\n${RULES_END}\n`);
    const before = await snapshotFiles(dir);
    await expect(run(dir)).rejects.toThrow("BEGIN markers");
    await writeJson(dir, MANIFEST_FILE, { schemaVersion: 2 });
    await expect(run(dir)).rejects.toThrow(MANIFEST_FILE);
    const after = await snapshotFiles(dir);
    expect(changedPaths(before, after)).toEqual([MANIFEST_FILE]);
  });

  it("--dry-run prints the plan and writes nothing", async () => {
    const dir = await project();
    const before = await snapshotFiles(dir);
    const r = await run(dir, { dryRun: true });
    expect(changedPaths(before, await snapshotFiles(dir))).toEqual([]);
    expect(r.files).toEqual(["cloudhal.ownership.json", "package.json"]);
    expect(r.dependencies.length).toBe(10);
    const text = describeUpgrade(r).join("\n");
    expect(text).toContain("would write:");
    expect(text).toContain("nothing written (--dry-run)");
    expect(text.split("\n")[0]).toBe(
      `cloudhal ${NEXT} upgrade --dry-run · starter blog 0.12.0 → ${NEXT}`,
    );
  });

  it("from the CLI: --dry-run with this CLI's own starter versions writes nothing", async () => {
    const dir = await project();
    const before = await snapshotFiles(dir);
    vi.spyOn(process, "cwd").mockReturnValue(dir);
    const out = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await main(["upgrade", "--dry-run"])).toBe(0);
    expect(changedPaths(before, await snapshotFiles(dir))).toEqual([]);
    const text = out.mock.calls.map((c) => String(c[0])).join("\n");
    // from a source checkout, @cloudhal/* links to it, as init does
    expect(text).toContain("dependencies.@cloudhal/cli");
    expect(text).toContain("→ link:");
    expect(text).toContain("npx cloudhal doctor");
  });
});

describe("cloudhal upgrade: downgrades", () => {
  it("refuses a project newer than this CLI, and moves it back with --allow-downgrade", async () => {
    const dir = await project("0.14.0");
    const before = await snapshotFiles(dir);
    await expect(run(dir)).rejects.toThrow("refusing to downgrade");
    await expect(run(dir, { dryRun: true })).rejects.toThrow("--allow-downgrade");
    expect(changedPaths(before, await snapshotFiles(dir))).toEqual([]);
    const r = await run(dir, { allowDowngrade: true });
    expect(r.starter).toEqual({ name: "blog", from: "0.14.0", to: NEXT });
    expect((await readJson(dir, MANIFEST_FILE)).starter).toEqual({ name: "blog", version: NEXT });
  });
});

describe("cloudhal upgrade --to", () => {
  const runner = () => vi.fn(async (_c: string, _a: readonly string[], _cwd: string) => 0);

  it("re-runs the target CLI with the other flags, in the project", async () => {
    const dir = await project();
    const before = await snapshotFiles(dir);
    const exec = runner();
    const r = await upgrade({
      projectDir: dir,
      cliVersion: NEXT,
      to: "0.14.1",
      dryRun: true,
      runner: exec,
    });
    expect(r).toEqual({
      kind: "rerun",
      command: "npx",
      args: ["@cloudhal/cli@0.14.1", "upgrade", "--dry-run"],
      exitCode: 0,
    });
    expect(exec).toHaveBeenCalledWith("npx", ["@cloudhal/cli@0.14.1", "upgrade", "--dry-run"], dir);
    await upgrade({ projectDir: dir, cliVersion: NEXT, to: "latest", runner: exec });
    expect(exec).toHaveBeenLastCalledWith("npx", ["@cloudhal/cli@latest", "upgrade"], dir);
    expect(changedPaths(before, await snapshotFiles(dir))).toEqual([]);
  });

  it("passes the target's exit code on, and runs locally when --to is this CLI", async () => {
    const dir = await project();
    const failing = vi.fn(async () => 3);
    const r = await upgrade({ projectDir: dir, cliVersion: NEXT, to: "0.14.0", runner: failing });
    expect(r.kind === "rerun" && r.exitCode).toBe(3);
    const same = runner();
    const local = await upgrade({
      projectDir: dir,
      cliVersion: NEXT,
      source: false,
      specs: SPECS,
      to: NEXT,
      dryRun: true,
      runner: same,
    });
    expect(local.kind).toBe("upgrade");
    expect(same).not.toHaveBeenCalled();
  });

  it("refuses an older target before running anything, unless --allow-downgrade", async () => {
    const dir = await project("0.12.0");
    const exec = runner();
    await expect(
      upgrade({ projectDir: dir, cliVersion: NEXT, to: "0.11.0", runner: exec }),
    ).rejects.toThrow("refusing to downgrade");
    expect(exec).not.toHaveBeenCalled();
    await upgrade({
      projectDir: dir,
      cliVersion: NEXT,
      to: "0.11.0",
      allowDowngrade: true,
      runner: exec,
    });
    expect(exec).toHaveBeenCalledWith(
      "npx",
      ["@cloudhal/cli@0.11.0", "upgrade", "--allow-downgrade"],
      dir,
    );
  });

  it("refuses bad input before running anything, from the CLI too", async () => {
    const dir = await project();
    const exec = runner();
    for (const bad of ["0.13.0; rm -rf ~", "^0.13.0", "https://example.com/cli.tgz"])
      await expect(upgrade({ projectDir: dir, to: bad, runner: exec })).rejects.toThrow(
        "--to takes an exact version",
      );
    expect(exec).not.toHaveBeenCalled();
    vi.spyOn(process, "cwd").mockReturnValue(dir);
    await expect(main(["upgrade", "--to", "$(id)"])).rejects.toThrow("--to takes an exact version");
    await expect(main(["doctor", "--allow-downgrade"])).rejects.toThrow(
      "cloudhal doctor does not take --allow-downgrade",
    );
  });
});

describe("the cloudhal-site-upgrade skill", () => {
  const steps = () => {
    const md = skillMarkdown("cloudhal-site-upgrade");
    return md.slice(md.indexOf("## Steps"), md.indexOf("## Never"));
  };

  it("runs info, upgrade --dry-run, upgrade, the install, upgrade --files, then doctor; deploys only when asked", () => {
    const s = steps();
    const order = [
      "npx cloudhal info --json",
      "npx cloudhal upgrade --to <target> --dry-run",
      "npx cloudhal upgrade --to <target>`, then the install command it prints",
      "npx cloudhal upgrade --files --dry-run",
      "run `npx cloudhal upgrade --files`",
      "Run `npx cloudhal doctor`",
      "Deploy only when the owner asks",
    ].map((needle) => s.indexOf(needle));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(s).toContain("npx @cloudhal/cli@latest upgrade");
    expect(s).not.toContain("npm pack");
  });

  it("works end to end: info, the dry run, the upgrade, then a clean doctor", async () => {
    const dir = await project();
    const i = await info({ projectDir: dir });
    expect(i.starter.version).toBe("0.12.0");
    const before = await snapshotFiles(dir);
    const plan = await run(dir, { dryRun: true });
    expect(changedPaths(before, await snapshotFiles(dir))).toEqual([]);
    const done = await run(dir);
    expect(done.files).toEqual(plan.files);
    expect(done.dependencies).toEqual(plan.dependencies);
    const d = await doctor({ projectDir: dir, cliVersion: NEXT });
    expect(d.ok).toBe(true);
    const codes = d.findings.map((f) => f.code);
    for (const code of ["manifest_missing", "agent_files_stale", "cli_behind"] as const)
      expect(codes).not.toContain(code);
    expect(d.starter).toEqual({ name: "blog", version: NEXT, from: "manifest" });
  });
});
