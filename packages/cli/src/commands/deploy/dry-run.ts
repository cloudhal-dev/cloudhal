/** `cloudhal deploy --dry-run`: Wrangler bundles a Worker into `<deploy dir>/out/<worker>`. */
import { rm } from "node:fs/promises";
import path from "node:path";
import { must } from "../../cloudflare/wrangler.ts";
import type { DeployContext } from "./context.ts";

/**
 * Bundles one Worker, from `cwd`. Wrangler does not empty its `--outdir`, and a chunk's name has a
 * hash of its content: without the removal, `out/` would keep the chunks of an earlier build, and
 * `scripts/release-bundle.ts` would put them in a bundle (#936).
 */
export async function bundleOnly(
  ctx: Pick<DeployContext, "dir" | "run">,
  worker: "site" | "admin",
  options: { cwd: string; configPath?: string },
): Promise<void> {
  const outdir = path.join(ctx.dir, "out", worker);
  await rm(outdir, { recursive: true, force: true });
  const config = options.configPath === undefined ? [] : ["-c", options.configPath];
  await must(ctx.run, ["deploy", ...config, "--dry-run", "--outdir", outdir], options.cwd);
}
