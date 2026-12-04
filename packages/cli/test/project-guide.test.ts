/**
 * RFC-0049 phase B: the project-guide files `init` writes. The AGENTS.md block (rendered from the
 * zone rules only, found with `indexOf`, appended without markers, refused on two BEGIN markers,
 * owner text kept byte for byte, idempotent), the CLAUDE.md line, the two coding-agent skills (the
 * repo's skill parser, the six spec fields only, `cloudhal.*` metadata) and the manifest (the
 * precompiled validator); `init` into a temp folder writes every one, and a second run nothing.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseFrontmatter, skillFromSource } from "@cloudhal/agent-runtime";
import { isValid } from "@cloudhal/core-contracts";
import { afterEach, describe, expect, it } from "vitest";
import { cliStarter, themeDifferences } from "../src/commands/deploy/release/theme-check.ts";
import { init } from "../src/commands/init.ts";
import {
  compactPaths,
  RULES_BEGIN,
  RULES_END,
  renderAgentRules,
  SKILL_NAMES,
} from "../src/project-guide/agent-rules.ts";
import {
  generatedFiles,
  MANIFEST_FILE,
  ownershipManifest,
  planProjectGuide,
  SKILL_ROOTS,
} from "../src/project-guide/guide-files.ts";
import {
  CLAUDE_IMPORT,
  ProjectGuideError,
  upsertAgentRules,
  withClaudeImport,
} from "../src/project-guide/merged-files.ts";
import { cliGuideOptions, writeProjectGuide } from "../src/project-guide/write-guide.ts";
import {
  MERGED_PATHS,
  MERGED_TOOL_PARTS,
  PLATFORM_HOOKS,
  STARTER_PLATFORM_PATHS,
} from "../src/project-guide/zones.ts";
import { cleanup, tmp } from "./fixtures/release-deploy.ts";

afterEach(() => cleanup());

const BLOCK = renderAgentRules();
const SKILL_FILES = SKILL_ROOTS.flatMap((root) => SKILL_NAMES.map((n) => `${root}/${n}/SKILL.md`));
const EVERY_FILE = ["AGENTS.md", "CLAUDE.md", MANIFEST_FILE, ...SKILL_FILES].sort();
const SPEC_FIELDS = [
  "name",
  "description",
  "license",
  "compatibility",
  "metadata",
  "allowed-tools",
];

describe("the AGENTS.md block", () => {
  it("is built from the zone rules alone, between the markers, with no CLI version", () => {
    expect(BLOCK.startsWith(`${RULES_BEGIN}\n# Cloudhal site project\n`)).toBe(true);
    expect(BLOCK.endsWith(`\n${RULES_END}`)).toBe(true);
    expect(BLOCK.indexOf(RULES_BEGIN, 1)).toBe(-1);
    expect(RULES_BEGIN).toBe("<!-- BEGIN:cloudhal-agent-rules v=1 -->");
    expect(BLOCK).not.toMatch(/\d+\.\d+\.\d+/);
    // RFC-0050: the platform files this CLI's starter ships, each with its hook; older releases'
    // platform files (the route, the layout, the package stylesheets) in one line, without hooks
    for (const p of STARTER_PLATFORM_PATHS) {
      expect(Object.hasOwn(PLATFORM_HOOKS, p), p).toBe(true);
      expect(BLOCK).toContain(`→ ${PLATFORM_HOOKS[p]}`);
    }
    expect(BLOCK).toContain("`src/styles/global.css` → src/styles/site.css");
    expect(BLOCK).not.toContain("→ a block type (cloudhal-theme-block)");
    expect(BLOCK).toContain("older release may also have its own routes, layout and package");
    expect(BLOCK).toContain(
      "`src/pages/[...path].astro` and its endpoints, `src/layouts/Base.astro`",
    );
    expect(BLOCK).toContain("`public/` (not `public/_headers`)");
    expect(BLOCK).toContain("`src/styles/{fonts,site}.css`");
    for (const p of MERGED_PATHS) expect(BLOCK).toContain(`\`${p}\`: tools own`);
    expect(Object.keys(MERGED_TOOL_PARTS).sort()).toEqual([...MERGED_PATHS].sort());
    for (const n of SKILL_NAMES) expect(BLOCK).toContain(`.agents/skills/${n}`);
    expect(renderAgentRules()).toBe(BLOCK);
  });

  it("compacts paths by directory, never bracing top-level files", () => {
    expect(compactPaths(["src/a.ts", "src/b.ts", "x.json", ".y.yml", "src/c/d.css"])).toEqual([
      "`src/{a,b}.ts`",
      "`x.json`",
      "`.y.yml`",
      "`src/c/d.css`",
    ]);
    expect(compactPaths(["src/a.ts", "src/b.md"])).toEqual(["`src/{a.ts,b.md}`"]);
  });

  it("is appended without markers, and replaced in place on the next run", () => {
    expect(upsertAgentRules(undefined, BLOCK)).toBe(`${BLOCK}\n`);
    expect(upsertAgentRules("", BLOCK)).toBe(`${BLOCK}\n`);
    expect(upsertAgentRules("# Mine", BLOCK)).toBe(`# Mine\n\n${BLOCK}\n`);
    const once = upsertAgentRules("# Mine\n", BLOCK);
    expect(once).toBe(`# Mine\n\n${BLOCK}\n`);
    expect(upsertAgentRules(once, BLOCK)).toBe(once);
  });

  it("keeps the owner's text before and after the markers byte for byte", () => {
    const before = "# My site\r\n\r\nUse tabs.\t  \n\n";
    const after = "\n\n## Notes\r\nKeep the café menu short.   \n<!-- mine -->";
    const stale = `${RULES_BEGIN}\nold rules\n${RULES_END}`;
    const out = upsertAgentRules(`${before}${stale}${after}`, BLOCK);
    expect(out).toBe(`${before}${BLOCK}${after}`);
    // a later block version is found by its BEGIN prefix and replaced too
    const v2 = `${before}<!-- BEGIN:cloudhal-agent-rules v=2 -->\nnewer\n${RULES_END}${after}`;
    expect(upsertAgentRules(v2, BLOCK)).toBe(`${before}${BLOCK}${after}`);
  });

  it("refuses two BEGIN markers, a lone END marker or a BEGIN without its END", () => {
    const two = `${BLOCK}\n\n${BLOCK}\n`;
    expect(() => upsertAgentRules(two, BLOCK)).toThrow(ProjectGuideError);
    expect(() => upsertAgentRules(two, BLOCK)).toThrow(/2 cloudhal-agent-rules BEGIN markers/);
    expect(() => upsertAgentRules(`x\n${RULES_END}\n`, BLOCK)).toThrow(/without its BEGIN/);
    expect(() => upsertAgentRules(`${RULES_BEGIN}\nx\n`, BLOCK)).toThrow(/no single END/);
    expect(() => upsertAgentRules(`${RULES_END}\n${RULES_BEGIN}\n`, BLOCK)).toThrow(
      /no single END/,
    );
  });

  it("refuses an oversized file and scans a hostile one in linear time", () => {
    expect(() => upsertAgentRules("x".repeat(1024 * 1024 + 1), BLOCK)).toThrow(/over 1048576/);
    const hostile = "<!-- BEGIN:cloudhal-agent-rule".repeat(30_000);
    const started = performance.now();
    expect(upsertAgentRules(hostile, BLOCK)).toBe(`${hostile}\n\n${BLOCK}\n`);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe("the CLAUDE.md line", () => {
  it("is added once to other content, and the file is never replaced", () => {
    expect(withClaudeImport(undefined)).toBe(`${CLAUDE_IMPORT}\n`);
    const mine = "# Claude notes\nPrefer small commits.";
    const once = withClaudeImport(mine);
    expect(once).toBe(`${mine}\n${CLAUDE_IMPORT}\n`);
    expect(withClaudeImport(once)).toBe(once);
    const already = `@AGENTS.md\r\n# Notes\r\n`;
    expect(withClaudeImport(already)).toBe(already);
  });
});

describe("the coding-agent skills", () => {
  it("parse with the repo's skill parser and use only the six spec fields", () => {
    for (const file of generatedFiles({ version: "0.13.0" }).filter(
      (f) => f.path !== MANIFEST_FILE,
    )) {
      const name = path.basename(path.dirname(file.path));
      const skill = skillFromSource({ name, markdown: file.content, references: {} });
      const { frontmatter, body } = parseFrontmatter(file.content);
      for (const key of Object.keys(frontmatter)) expect(SPEC_FIELDS).toContain(key);
      expect(skill.manifest.metadata).toEqual({
        "cloudhal.schemaVersion": "1",
        "cloudhal.audience": "coding-agent",
        "cloudhal.managed": "true",
      });
      expect(skill.cloudhal.schemaVersion).toBe(1);
      const steps = body.slice(body.indexOf("## Steps"));
      expect(steps).toMatch(/^## Steps\n\n1\. Run `npx cloudhal info --json`/);
      expect(SKILL_NAMES).toContain(name);
    }
  });
});

describe("the ownership manifest", () => {
  it("validates, with source only from a source checkout", async () => {
    const released = ownershipManifest({ version: "0.13.0" });
    expect(released).toEqual({ schemaVersion: 1, starter: { name: "blog", version: "0.13.0" } });
    expect(isValid("ownership-manifest", released)).toBe(true);
    const source = ownershipManifest({ version: "0.13.0", source: true });
    expect(source.starter.source).toBe(true);
    expect(isValid("ownership-manifest", source)).toBe(true);
    // this test runs from the checkout: init marks its manifest as a source copy
    expect((await cliGuideOptions()).source).toBe(true);
  });
});

describe("writing the guide", () => {
  it("init writes every file; a second run changes nothing", async () => {
    const dir = path.join(tmp("guide-init-"), "site");
    const { projectDir } = await init({ dir, name: "Guide Site" });
    const options = await cliGuideOptions();
    for (const rel of EVERY_FILE) expect(existsSync(path.join(projectDir, rel)), rel).toBe(true);
    const manifest = JSON.parse(await readFile(path.join(projectDir, MANIFEST_FILE), "utf8"));
    expect(isValid("ownership-manifest", manifest)).toBe(true);
    expect(manifest).toEqual(ownershipManifest(options));
    expect(await readFile(path.join(projectDir, "AGENTS.md"), "utf8")).toBe(`${BLOCK}\n`);
    expect(await readFile(path.join(projectDir, "CLAUDE.md"), "utf8")).toBe(`${CLAUDE_IMPORT}\n`);
    for (const name of SKILL_NAMES) {
      const [a, b] = SKILL_ROOTS.map((root) => path.join(projectDir, root, name, "SKILL.md"));
      expect(await readFile(a as string, "utf8")).toBe(await readFile(b as string, "utf8"));
    }
    expect(await writeProjectGuide(projectDir, options)).toEqual([]);
    // the guide files and src/styles/site.css keep a stock project deployable with --release
    expect(existsSync(path.join(projectDir, "src/styles/site.css"))).toBe(true);
    expect(await themeDifferences(projectDir, await cliStarter())).toEqual([]);
  });

  it("puts the block into an existing AGENTS.md and the line into an existing CLAUDE.md", async () => {
    const dir = tmp("guide-merge-");
    await writeFile(path.join(dir, "AGENTS.md"), "# House rules\n\nNo emojis.\n");
    await writeFile(path.join(dir, "CLAUDE.md"), "Be brief.\n");
    const o = { version: "0.13.0" };
    expect(await writeProjectGuide(dir, o)).toEqual(EVERY_FILE);
    const agents = await readFile(path.join(dir, "AGENTS.md"), "utf8");
    expect(agents).toBe(`# House rules\n\nNo emojis.\n\n${BLOCK}\n`);
    expect(await readFile(path.join(dir, "CLAUDE.md"), "utf8")).toBe("Be brief.\n@AGENTS.md\n");
    await writeFile(path.join(dir, "AGENTS.md"), `${agents}\nAfter the block: mine.\n`);
    expect(await writeProjectGuide(dir, o)).toEqual([]);
    expect(planProjectGuide(() => undefined, o).map((f) => f.path)).toEqual(EVERY_FILE);
  });

  it("writes nothing when AGENTS.md has two BEGIN markers", async () => {
    const dir = tmp("guide-broken-");
    const broken = `${BLOCK}\n${BLOCK}\n`;
    await writeFile(path.join(dir, "AGENTS.md"), broken);
    await expect(writeProjectGuide(dir, { version: "0.13.0" })).rejects.toThrow(
      /2 cloudhal-agent-rules BEGIN markers/,
    );
    expect(await readFile(path.join(dir, "AGENTS.md"), "utf8")).toBe(broken);
    for (const rel of EVERY_FILE.filter((p) => p !== "AGENTS.md"))
      expect(existsSync(path.join(dir, rel)), rel).toBe(false);
  });

  it("refuses a guide path that is not a regular file", async () => {
    const dir = tmp("guide-dir-");
    await mkdir(path.join(dir, "CLAUDE.md"));
    await expect(writeProjectGuide(dir, { version: "0.13.0" })).rejects.toThrow(
      /CLAUDE\.md is not a regular file/,
    );
    expect(existsSync(path.join(dir, MANIFEST_FILE))).toBe(false);
  });
});
