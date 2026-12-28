/**
 * Switches this checkout to `@astrojs/cloudflare` 15 for the CI job that runs the Cloudflare tests
 * with it (RFC-0062 phase 2, #916). The committed catalog and lockfile stay on 14 until phase 4.
 *
 *   node scripts/adapter-15.ts            # edit pnpm-workspace.yaml, then:
 *   pnpm install --no-frozen-lockfile
 *   node scripts/adapter-15.ts --check    # fail unless every importer really got these versions
 *
 * To go back: `git checkout pnpm-workspace.yaml pnpm-lock.yaml && pnpm install`.
 *
 * Why an edit in the job and not an aliased dev dependency: `@astrojs/cloudflare` is imported by
 * the site's `astro.config.mjs` and by `@cloudhal/astro-renderer`'s Worker entry, so both must
 * resolve to 15 under its real name, beside the same Astro and Vite. An alias would need links
 * moved by hand, and would add a second Vite plugin, Miniflare and workerd to every install.
 *
 * Both versions are exact: the plugin pins its own dependencies exactly, and pnpm keeps what the
 * lockfile already has for the rest. Raise them by hand (Dependabot does not see them).
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveFrom } from "../packages/cli/src/project-guide/toolchain.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WORKSPACE = path.join(ROOT, "pnpm-workspace.yaml");

export const ADAPTER = "15.0.0";
export const VITE_PLUGIN = "2.2.3";

/** `pnpm-workspace.yaml` with the catalog's adapter and an override for its Vite plugin. */
export function withAdapter15(yaml: string): string {
  const lines = yaml.split("\n");
  const at = (start: string) => {
    const found = lines.flatMap((l, i) => (l.startsWith(start) ? [i] : []));
    if (found.length !== 1)
      throw new Error(`pnpm-workspace.yaml: expected one line starting with ${start}`);
    return found[0] as number;
  };
  lines[at('  "@astrojs/cloudflare": ')] = `  "@astrojs/cloudflare": ${ADAPTER}`;
  lines.splice(at("overrides:") + 1, 0, `  "@cloudflare/vite-plugin": ${VITE_PLUGIN}`);
  return lines.join("\n");
}

async function check(): Promise<void> {
  for (const importer of ["starters/blog", "packages/astro-renderer"]) {
    const adapter = await resolveFrom(path.join(ROOT, importer), "@astrojs/cloudflare");
    const plugin = adapter && (await resolveFrom(adapter.dir, "@cloudflare/vite-plugin"));
    const found = `@astrojs/cloudflare ${adapter?.version} with @cloudflare/vite-plugin ${plugin?.version}`;
    if (adapter?.version !== ADAPTER || plugin?.version !== VITE_PLUGIN)
      throw new Error(`${importer} has ${found}; expected ${ADAPTER} and ${VITE_PLUGIN}`);
    console.log(`${importer}: ${found}`);
  }
}

if (import.meta.main) {
  if (process.argv.includes("--check")) await check();
  else await writeFile(WORKSPACE, withAdapter15(await readFile(WORKSPACE, "utf8")));
}
