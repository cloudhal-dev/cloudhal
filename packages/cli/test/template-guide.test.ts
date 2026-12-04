/**
 * RFC-0049 phase B in the cloudhal-template sync: the published CLI's project-guide renderer is
 * found next to its starter (`dist/src/project-guide`, built here the way
 * scripts/build-packages.ts builds it: types stripped, `.ts` specifiers as `.js`), loads with Node
 * built-ins only, puts the files `cloudhal init` writes into the plan, keeps the template's own
 * AGENTS.md text, and after one sync `--check` finds nothing to do. A release without the
 * renderer plans no guide files.
 */
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { shipsFile } from "../../../scripts/build-packages.ts";
import { guideModulePath, loadProjectGuide } from "../../../scripts/template-guide.ts";
import { applySync, planSync } from "../../../scripts/template-plan.ts";
import { renderAgentRules } from "../src/project-guide/agent-rules.ts";
import { generatedFiles } from "../src/project-guide/guide-files.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, "../../..");
const GUIDE_SRC = path.join(ROOT, "packages/cli/src/project-guide");
const VERSION = "0.13.0";
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

let tmp: string;
let pkg: string;
let starter: string;
let template: string;

async function put(root: string, rel: string, data: string): Promise<void> {
  await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
  await writeFile(path.join(root, rel), data);
}

/** `dist/src/project-guide` as the package build writes it: every `.ts` stripped to `.js`. */
async function publishGuide(): Promise<void> {
  const out = path.join(pkg, "dist/src/project-guide");
  await mkdir(out, { recursive: true });
  for (const name of await readdir(GUIDE_SRC)) {
    if (name.endsWith(".json")) await cp(path.join(GUIDE_SRC, name), path.join(out, name));
    if (!name.endsWith(".ts")) continue;
    const js = stripTypeScriptTypes(await readFile(path.join(GUIDE_SRC, name), "utf8"));
    await writeFile(path.join(out, name.replace(/\.ts$/, ".js")), js.replaceAll('.ts";', '.js";'));
  }
}

async function fixtures(): Promise<void> {
  const deps = {
    "@cloudhal/astro-renderer": VERSION,
    "@cloudhal/cli": VERSION,
    astro: "7.4.13",
  };
  await put(pkg, "package.json", json({ name: "@cloudhal/cli", version: VERSION, type: "module" }));
  await put(starter, "src/styles/site.css", "");
  await put(starter, "public/robots.txt", "User-agent: *\n");
  await put(starter, "astro.config.mjs", "export default {};\n");
  await put(starter, "tsconfig.json", "{}\n");
  await put(
    starter,
    "package.json",
    json({ name: "s", type: "module", scripts: { deploy: "cloudhal deploy" }, dependencies: deps }),
  );
  await put(template, "src/styles/site.css", "");
  await put(template, "public/robots.txt", "User-agent: *\n");
  await put(template, "astro.config.mjs", "export default {};\n");
  await put(template, "tsconfig.json", "{}\n");
  await put(template, "AGENTS.md", "# Template notes\n\nKeep the README current.\n");
  const own = { name: "cloudhal-blog", type: "module", scripts: { deploy: "cloudhal deploy" } };
  await put(
    template,
    "package.json",
    json({
      ...own,
      dependencies: {
        ...deps,
        "@cloudhal/astro-renderer": `^${VERSION}`,
        "@cloudhal/cli": `^${VERSION}`,
      },
    }),
  );
}

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "template-guide-"));
  pkg = path.join(tmp, "package");
  starter = path.join(pkg, "dist/assets/starters/blog");
  template = path.join(tmp, "template");
  await fixtures();
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe("the template sync's project guide", () => {
  it("ships in the published CLI: the skill and block text are code, not .md assets", async () => {
    const names = (await readdir(GUIDE_SRC)).filter((n) => n.endsWith(".ts"));
    expect(names).toEqual(expect.arrayContaining(["guide-files.ts", "skills-text.ts"]));
    for (const n of names)
      expect(shipsFile("cli", `src/project-guide/${n}`, new Set()), n).toBe(true);
    expect((await readdir(GUIDE_SRC)).filter((n) => n.endsWith(".md"))).toEqual([]);
  });

  it("finds no renderer in a release from before phase B, and plans no guide files", async () => {
    expect(await loadProjectGuide(starter)).toBeUndefined();
    const ops = await planSync({ starterDir: starter, templateDir: template, version: VERSION });
    expect(ops.map((op) => op.path)).toEqual([]);
  });

  it("writes what init writes with the published renderer, then --check passes", async () => {
    await publishGuide();
    expect(guideModulePath(starter)).toBe(path.join(pkg, "dist/src/project-guide/guide-files.js"));
    const guide = await loadProjectGuide(starter);
    if (!guide) throw new Error("the published renderer did not load");
    const options = { starterDir: starter, templateDir: template, version: VERSION, guide };
    const ops = await planSync(options);
    const generated = generatedFiles({ version: VERSION }).map((f) => f.path);
    expect(ops.map((op) => op.path)).toEqual(["AGENTS.md", "CLAUDE.md", ...generated].sort());
    expect(ops.every((op) => op.kind === "write")).toBe(true);
    await applySync(template, ops);
    expect(await readFile(path.join(template, "AGENTS.md"), "utf8")).toBe(
      `# Template notes\n\nKeep the README current.\n\n${renderAgentRules()}\n`,
    );
    expect(
      JSON.parse(await readFile(path.join(template, "cloudhal.ownership.json"), "utf8")),
    ).toEqual({
      schemaVersion: 1,
      starter: { name: "blog", version: VERSION },
    });
    expect(await planSync(options)).toEqual([]);

    // the script itself, offline: --check exits 0 on the synced template
    const out = execFileSync(
      process.execPath,
      [
        path.join(ROOT, "scripts/template-sync.ts"),
        "--template",
        template,
        "--version",
        VERSION,
        "--starter",
        starter,
        "--check",
      ],
      { encoding: "utf8" },
    );
    expect(out).toContain(`cloudhal-template is current at ${VERSION}`);
  });
});
