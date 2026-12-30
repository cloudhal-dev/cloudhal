/** Which secrets a Worker has (`wrangler secret list`): names only, Cloudflare never gives values. */
import type { WranglerRunner } from "./wrangler.ts";

export async function workerSecretNames(
  run: WranglerRunner,
  worker: string,
  cwd: string,
): Promise<Set<string>> {
  const r = await run(["secret", "list", "--name", worker, "--format", "json"], {
    cwd,
    quiet: true,
  });
  if (r.code !== 0) {
    // A Worker that does not exist yet has no secrets; any other failure must stop the deploy,
    // or the secrets would be replaced and what they encrypt lost.
    if (/not found|10007/i.test(r.stderr + r.stdout)) return new Set();
    throw new Error(
      `could not list the secrets of ${worker}:\n${(r.stderr || r.stdout).slice(-2000)}`,
    );
  }
  try {
    return new Set((JSON.parse(r.stdout) as { name: string }[]).map((s) => s.name));
  } catch {
    throw new Error(`could not read the secret list of ${worker}`);
  }
}
