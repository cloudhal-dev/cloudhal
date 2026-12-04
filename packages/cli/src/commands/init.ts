import { access, cp, mkdir, readdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { assetDir } from "../assets.ts";
import { writeProjectConfig } from "../config.ts";
import { cliGuideOptions, writeProjectGuide } from "../project-guide/write-guide.ts";
import { pnpmWorkspaceYaml } from "../project-setup.ts";
import { seedProjectSite } from "../seed-site.ts";
import { starterFilter } from "../starter-files.ts";
import { starterPackage } from "../starter-package.ts";

export { findWorkspaceRoot } from "../starter-package.ts";

export interface InitOptions {
  readonly dir: string;
  readonly name?: string;
  readonly starter?: string;
  readonly log?: (line: string) => void;
  /**
   * The folder the project will live in when `dir` is only a staging folder it is moved from
   * (`cloudhal studio --init-if-empty`): relative `link:` paths to a source checkout are computed
   * from here. Default: `dir`.
   */
  readonly finalDir?: string;
}

async function exists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * A package name from a site name: lowercase, every run of other characters one `-`, no `-` at
 * either end, at most 64 characters. One pass, linear in the input (no backtracking regex: CodeQL
 * js/polynomial-redos).
 */
export function slugify(s: string): string {
  let out = "";
  let dash = false;
  for (const ch of s.toLowerCase()) {
    if ((ch >= "a" && ch <= "z") || (ch >= "0" && ch <= "9")) {
      if (dash && out) {
        // a dash only when the character after it fits too: never a trailing "-"
        if (out.length + 2 > 64) break;
        out += "-";
      }
      dash = false;
      out += ch;
      if (out.length >= 64) break;
    } else dash = true;
  }
  return out || "site";
}

export interface InitResult {
  readonly projectDir: string;
  readonly siteId: string;
  /**
   * The `@cloudhal/*` dependencies are `link:`s to the monorepo checkout this CLI runs from (its
   * versions may not be on npm yet); such a project installs with pnpm.
   */
  readonly linked: boolean;
}

export async function init(options: InitOptions): Promise<InitResult> {
  const log = options.log ?? (() => {});
  const projectDir = path.resolve(options.dir);
  const starter = options.starter ?? "blog";
  const startersDir = await assetDir("starters");
  if (!startersDir) throw new Error("no starters found in this cloudhal installation");
  const starterDir = path.join(startersDir, starter);
  if (!(await exists(starterDir)))
    throw new Error(`unknown starter "${starter}" (looked in ${startersDir})`);
  if ((await exists(projectDir)) && (await readdir(projectDir)).length > 0) {
    throw new Error(`${projectDir} is not empty`);
  }
  await mkdir(projectDir, { recursive: true });

  await cp(starterDir, projectDir, { recursive: true, filter: await starterFilter(starterDir) });
  // Published starters carry `_gitignore` (npm strips .gitignore from tarballs).
  if (await exists(path.join(projectDir, "_gitignore")))
    await rename(path.join(projectDir, "_gitignore"), path.join(projectDir, ".gitignore"));
  log(`copied starter "${starter}"`);

  const name = options.name ?? path.basename(projectDir);
  const slug = slugify(name);
  const pkgPath = path.join(projectDir, "package.json");
  // Inside the monorepo workspace the starter keeps workspace:/catalog: links. Published starters
  // already carry real versions. From a source checkout, anywhere else, the packages are linked to
  // that checkout: their version need not exist on npm yet (`starterPackage`).
  const {
    pkg,
    inWorkspace,
    linkedTo: repo,
  } = await starterPackage(
    projectDir,
    projectDir,
    options.finalDir ? { finalDir: options.finalDir } : {},
  );
  const out = { ...pkg, name: slug, private: true };
  await writeFile(pkgPath, `${JSON.stringify(out, null, 2)}\n`);
  if (repo) log(`linked @cloudhal/* to ${repo} (install with pnpm)`);
  // pnpm 12 fails the install unless the native builds are allowed (settings-only workspace file;
  // inside the monorepo its own file already allows them).
  if (!inWorkspace)
    await writeFile(path.join(projectDir, "pnpm-workspace.yaml"), pnpmWorkspaceYaml());

  const dataDir = ".cloudhal";
  const site = await seedProjectSite(projectDir, { dataDir, name, slug });
  // RFC-0006 owner decision 4: new projects record cookie-less analytics by default.
  // RFC-0007 §15.4: reader comments are available to the deployment, but stay off for the site
  // until someone turns them on in Studio (D4).
  await writeProjectConfig(projectDir, {
    siteId: site.id,
    dataDir,
    analytics: { enabled: true },
    comments: { available: true },
  });
  log(`seeded site ${site.id} (${name}) in ${dataDir}/`);
  // RFC-0049 §4–5: the release it came from, the agent rules and the coding-agent skills.
  await writeProjectGuide(projectDir, await cliGuideOptions(starter));
  log("wrote AGENTS.md, CLAUDE.md, cloudhal.ownership.json and the coding-agent skills");
  return { projectDir, siteId: site.id, linked: repo !== undefined };
}
