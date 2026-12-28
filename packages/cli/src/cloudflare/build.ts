import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { readSiteBuild, type SiteBuild, stampBuildOutputs } from "./build-output.ts";

/**
 * Builds the project's Site Worker (`CLOUDHAL_TARGET=cloudflare astro build`) and describes what
 * this build wrote; output left from an earlier build is never returned (`build-output.ts`).
 */
export async function buildSiteWorker(
  projectDir: string,
  log: (line: string) => void = () => {},
): Promise<SiteBuild> {
  const require = createRequire(path.join(projectDir, "package.json"));
  const astroBin = path.join(path.dirname(require.resolve("astro/package.json")), "bin/astro.mjs");
  const { VITEST: _v, NODE_ENV: _n, ...env } = process.env;
  const before = await stampBuildOutputs(projectDir);
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, [astroBin, "build"], {
      cwd: projectDir,
      env: { ...env, CLOUDHAL_TARGET: "cloudflare" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    const onData = (chunk: Buffer) => {
      output += chunk.toString();
      for (const line of chunk.toString().split("\n")) if (line.trim()) log(line);
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.once("exit", (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`astro build failed (${code}):\n${output.slice(-4000)}`)),
    );
  });
  return readSiteBuild(projectDir, before);
}
