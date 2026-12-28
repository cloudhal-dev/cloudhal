import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { parseVersion } from "../project-guide/semver-range.ts";
import { resolveFrom } from "../project-guide/toolchain.ts";
import { withBuildConfig } from "./build-config.ts";
import { readSiteBuild, type SiteBuild, stampBuildOutputs } from "./build-output.ts";
import { buildConfigOf, dropOldBuild, dropOutput, handOver, readSiteConfig } from "./hand-over.ts";

export interface SiteBuildOptions {
  /** `cloudhal deploy`'s directory (default `.cloudhal/deploy`): an adapter 15 build goes to `site/` in it. */
  readonly deployDir?: string;
}

/**
 * Builds the project's Site Worker (`CLOUDHAL_TARGET=cloudflare astro build`) and describes what
 * this build wrote; output left from an earlier build is never returned (`build-output.ts`).
 * `configPath` is the Wrangler config that deploys it, whichever adapter is installed, and plain
 * `wrangler deploy` in the project ships the same build (RFC-0062).
 */
export async function buildSiteWorker(
  projectDir: string,
  log: (line: string) => void = () => {},
  options: SiteBuildOptions = {},
): Promise<SiteBuild> {
  const adapter = await resolveFrom(projectDir, "@astrojs/cloudflare");
  // From 15 on the adapter reads `cloudflare.config.ts` only (an unknown version: as before).
  if ((parseVersion(adapter?.version ?? "")?.major ?? 0) < 15) {
    const before = await stampBuildOutputs(projectDir);
    await astroBuild(projectDir, log);
    return readSiteBuild(projectDir, before);
  }
  const config = await readSiteConfig(projectDir);
  return withBuildConfig(projectDir, buildConfigOf(projectDir, config), async (signal) => {
    await dropOldBuild(projectDir);
    const before = await stampBuildOutputs(projectDir);
    try {
      await astroBuild(projectDir, log, signal);
      const build = await readSiteBuild(projectDir, before);
      if (build.layout === "wrangler") return build;
      const deployDir = options.deployDir ?? path.join(projectDir, ".cloudhal/deploy");
      return await handOver(projectDir, { build, config, siteDir: path.join(deployDir, "site") });
    } finally {
      await dropOutput(projectDir);
    }
  });
}

/** `astro build` for Cloudflare; `signal` ends it. */
async function astroBuild(
  projectDir: string,
  log: (line: string) => void,
  signal?: AbortSignal,
): Promise<void> {
  const require = createRequire(path.join(projectDir, "package.json"));
  const astroBin = path.join(path.dirname(require.resolve("astro/package.json")), "bin/astro.mjs");
  const { VITEST: _v, NODE_ENV: _n, ...env } = process.env;
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, [astroBin, "build"], {
      cwd: projectDir,
      env: { ...env, CLOUDHAL_TARGET: "cloudflare" },
      stdio: ["ignore", "pipe", "pipe"],
      ...(signal ? { signal } : {}),
    });
    let output = "";
    const onData = (chunk: Buffer) => {
      output += chunk.toString();
      for (const line of chunk.toString().split("\n")) if (line.trim()) log(line);
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.once("error", reject);
    child.once("exit", (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`astro build failed (${code}):\n${output.slice(-4000)}`)),
    );
  });
}
