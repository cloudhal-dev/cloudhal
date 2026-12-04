/**
 * What `platform.css` changes in an old copy of the starter (RFC-0050 §4, "Old copies"). The old
 * copy's own CSS is unlayered, so it wins property by property: `platform.css` only fills in the
 * selector and property pairs the copy lacks, and keyframes it does not define. This is a static
 * diff, no site build: the old copy's `features/*.css` go through the same compile as the platform
 * sources (its `@theme` blocks left out, the package remap in), and both sides are listed as
 * `at-rule context › selector › property` keys.
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { compileSources, loadTailwind, REMAP, SOURCE_DIR } from "./compile.ts";
import { type CssNode, parseCss, propertyOf, splitSelectors } from "./css-tree.ts";

const SEP = " › ";

function collectKeys(nodes: readonly CssNode[], context: string[], into: Set<string>): void {
  for (const node of nodes) {
    if (node.kind === "rule") {
      const props = (node.children ?? []).filter((c) => c.kind === "decl").map(propertyOf);
      for (const selector of splitSelectors(node.prelude))
        for (const prop of props) into.add([...context, selector, prop].join(SEP));
      // nested at-rules a flattened rule kept (e.g. `@starting-style` inside a rule)
      const nested = (node.children ?? []).filter((c) => c.kind !== "decl");
      if (nested.length) collectKeys(nested, [...context, node.prelude], into);
    } else if (node.kind === "at" && node.prelude.startsWith("@keyframes ")) {
      into.add([...context, node.prelude].join(SEP));
    } else if (node.children) {
      collectKeys(node.children, [...context, node.prelude], into);
    }
  }
}

/** The keys of the rules a compiled stylesheet holds in `@layer components { @layer cloudhal }`. */
export function layeredKeys(css: string): Set<string> {
  const keys = new Set<string>();
  const components = parseCss(css).find((n) => n.prelude === "@layer components");
  const cloudhal = components?.children?.find((n) => n.prelude === "@layer cloudhal");
  collectKeys(cloudhal?.children ?? [], [], keys);
  return keys;
}

/** A stylesheet without its `@theme` blocks (an old `tokens.css`: the remap stands in). */
function withoutTheme(css: string): string {
  let out = "";
  let last = 0;
  for (const node of parseCss(css)) {
    if (node.kind !== "at" || !node.prelude.startsWith("@theme")) continue;
    out += css.slice(last, node.start);
    last = node.end;
  }
  return out + css.slice(last);
}

/**
 * The fills `platform.css` brings to the copy whose stylesheets are in `featuresDir`: for each
 * `context › selector` (or `@keyframes`), the properties the copy lacks, sorted.
 */
export async function platformFills(
  platformCss: string,
  featuresDir: string,
): Promise<Record<string, string[]>> {
  const files = (await readdir(featuresDir)).filter((f) => f.endsWith(".css")).sort();
  const sources = await Promise.all(
    files.map(async (f) => withoutTheme(await readFile(path.join(featuresDir, f), "utf8"))),
  );
  const remap = await readFile(path.join(SOURCE_DIR, REMAP), "utf8");
  const old = layeredKeys(await compileSources(remap, sources, await loadTailwind()));
  const fills: Record<string, string[]> = {};
  for (const key of [...layeredKeys(platformCss)].sort()) {
    if (old.has(key)) continue;
    const parts = key.split(SEP);
    const keyframes = (parts.at(-1) as string).startsWith("@keyframes ");
    const at = keyframes ? key : parts.slice(0, -1).join(SEP);
    fills[at] ??= [];
    if (!keyframes) fills[at].push(parts.at(-1) as string);
  }
  return fills;
}
