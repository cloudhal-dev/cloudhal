/**
 * Which project files import a file `cloudhal upgrade --files` plans to remove (RFC-0050 §8.4):
 * an owner's page importing `../layouts/Base.astro`, a stylesheet importing a package copy. Such
 * a file is kept, with the importer named, so the project still builds.
 *
 * A reference is a quoted specifier (`"…"`, `'…'`, `` `…` ``, up to `?`) that ends with the
 * file's name, resolved from the importing file: `./` and `../` relative, `/src/…` root-relative,
 * `@/` and `~/` as `src/` (the usual aliases). A `.ts`/`.js` file also matches without its
 * extension. Linear `indexOf` scans with a bounded look-back, after a size check (hard rule 13).
 */
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

/** Files this large are not scanned (no theme file comes near it). */
export const MAX_SCANNED_BYTES = 1024 * 1024;
/** A specifier is at most this long. */
const MAX_SPECIFIER = 512;
/** The files that can import another: code, markup and stylesheets. */
const SCANNED = [".astro", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".mts", ".md", ".mdx", ".css"];
const QUOTES = new Set(['"', "'", "`"]);

/** True for a file whose imports are scanned. */
export const scanned = (p: string): boolean =>
  SCANNED.some((e) => p.endsWith(e)) && !p.endsWith(".d.ts");

/** Each quoted specifier in `text` that ends with `name`. */
export function specifiersEnding(text: string, name: string): string[] {
  const out: string[] = [];
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
    const end = at + name.length;
    const close = text[end];
    if (close === undefined || !(QUOTES.has(close) || close === "?")) continue;
    let i = at - 1;
    while (i >= 0 && at - i <= MAX_SPECIFIER && !QUOTES.has(text[i] as string) && text[i] !== "\n")
      i--;
    if (i < 0 || at - i > MAX_SPECIFIER || !QUOTES.has(text[i] as string)) continue;
    out.push(text.slice(i + 1, end));
  }
  return out;
}

/** The project path `spec` names from `from` (project-relative, `/`), or `undefined`. */
export function resolveSpecifier(from: string, spec: string): string | undefined {
  if (spec.startsWith("./") || spec.startsWith("../"))
    return path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
  if (spec.startsWith("/src/")) return path.posix.normalize(spec.slice(1));
  if (spec.startsWith("@/") || spec.startsWith("~/"))
    return path.posix.normalize(`src/${spec.slice(2)}`);
  return undefined;
}

/** The names a reference to `target` may end with: its file name, and without `.ts`/`.js`. */
function namesOf(target: string): string[] {
  const base = path.posix.basename(target);
  const stem = base.endsWith(".ts") || base.endsWith(".js") ? base.slice(0, -3) : undefined;
  return stem ? [base, stem] : [base];
}

/** The targets `text` (the file `from`) refers to. */
export function referencedTargets(
  from: string,
  text: string,
  targets: readonly string[],
): string[] {
  return targets.filter((target) =>
    namesOf(target).some((name) =>
      specifiersEnding(text, name).some((spec) => {
        const resolved = resolveSpecifier(from, spec);
        return (
          resolved === target ||
          (name !== path.posix.basename(target) && resolved === target.slice(0, -3))
        );
      }),
    ),
  );
}

/**
 * For each of `targets`, the files of `files` (project-relative) that refer to it. Files over the
 * size limit, and those of other kinds, are not read.
 */
export async function importers(
  projectDir: string,
  files: readonly string[],
  targets: readonly string[],
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (targets.length === 0) return out;
  for (const file of files) {
    if (!scanned(file)) continue;
    const abs = path.join(projectDir, file);
    if ((await stat(abs)).size > MAX_SCANNED_BYTES) continue;
    const text = await readFile(abs, "utf8");
    for (const target of referencedTargets(file, text, targets))
      out.set(target, [...(out.get(target) ?? []), file]);
  }
  return out;
}
