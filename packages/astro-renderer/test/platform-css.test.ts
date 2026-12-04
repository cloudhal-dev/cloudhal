/**
 * RFC-0050 §4: the shape of the generated `platform.css` (`node scripts/platform-css.ts`; its
 * `--check` in `pnpm check` keeps it current). Tailwind's order statements first, then the
 * `@property` registrations, Tailwind's fallback for browsers without `@property`, and every rule
 * in `@layer components { @layer cloudhal { … } }`; no `!important` (in a layer it would beat the
 * project's unlayered CSS); every `--tw-*` it reads registered; Tailwind's greys and white resolved
 * to the `--ch-color-*` roles, never to literal zinc.
 */
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { type CssNode, parseCss, propertyOf } from "../../../scripts/platform-css/css-tree.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const FILE = path.resolve(here, "../src/styles/platform.css");
const css = await readFile(FILE, "utf8");
const top = parseCss(css);

/** Every node under `nodes`, depth first, with its at-rule ancestors. */
function* walk(nodes: readonly CssNode[], context: string[] = []): Generator<[CssNode, string[]]> {
  for (const node of nodes) {
    yield [node, context];
    if (node.children) yield* walk(node.children, [...context, node.prelude]);
  }
}

const layered = top.find((n) => n.prelude === "@layer components");
const cloudhal = layered?.children?.find((n) => n.prelude === "@layer cloudhal");
const cloudhalText = cloudhal ? css.slice(cloudhal.start, cloudhal.end) : "";

/** The names after each `var(` in `text` that start with `prefix` (an `indexOf` scan). */
function varReads(text: string, prefix: string): Set<string> {
  const names = new Set<string>();
  const open = `var(${prefix}`;
  for (let at = text.indexOf(open); at >= 0; at = text.indexOf(open, at + 1)) {
    let end = at + 4;
    while (end < text.length && !",) ".includes(text[end] as string)) end++;
    names.add(text.slice(at + 4, end));
  }
  return names;
}

/** `oklch(L% C H)` as numbers, so `0.016` and `.016` compare equal. */
function oklchValues(text: string): string[] {
  const out: string[] = [];
  for (let at = text.indexOf("oklch("); at >= 0; at = text.indexOf("oklch(", at + 1)) {
    const inner = text.slice(at + 6, text.indexOf(")", at));
    out.push(
      inner
        .split(" ")
        .filter(Boolean)
        .map((p) => String(Number.parseFloat(p)))
        .join(" "),
    );
  }
  return out;
}

/** A value without its `var(…)` groups: a role's hand-written fallback is not a literal colour. */
function withoutVars(value: string): string {
  let out = "";
  let i = 0;
  for (let at = value.indexOf("var("); at >= 0; at = value.indexOf("var(", i)) {
    out += value.slice(i, at);
    let depth = 0;
    for (i = at + 3; i < value.length; i++) {
      if (value[i] === "(") depth++;
      else if (value[i] === ")" && --depth === 0) break;
    }
    i++;
  }
  return out + value.slice(i);
}

describe("platform.css (generated)", () => {
  it("starts with Tailwind's order statements", () => {
    expect(top.slice(0, 2).map((n) => [n.prelude, n.children === undefined])).toEqual([
      ["@layer properties", true],
      ["@layer theme, base, components, utilities", true],
    ]);
    // only comments (the generated-file header) come before them
    expect(css.slice(0, top[0]?.start).trim().endsWith("*/")).toBe(true);
  });

  it("has registrations, Tailwind's fallback and one components.cloudhal block at the top", () => {
    const rest = top.slice(2).map((n) => n.prelude.split(" ").slice(0, 2).join(" "));
    const kinds = new Set(rest.map((p) => (p.startsWith("@property --tw-") ? "@property" : p)));
    expect([...kinds]).toEqual(["@property", "@layer properties", "@layer components"]);
    expect(rest.filter((p) => p === "@layer components")).toHaveLength(1);
    expect(layered?.children?.map((n) => n.prelude)).toEqual(["@layer cloudhal"]);
    expect(cloudhal?.children?.length).toBeGreaterThan(500);
  });

  it("keeps every rule inside @layer components { @layer cloudhal { … } }", () => {
    for (const [node, context] of walk(top)) {
      if (node.kind !== "rule") continue;
      if (context[0] === "@layer properties") {
        // Tailwind's fallback only resets its own variables
        for (const d of node.children ?? []) expect(propertyOf(d)).toMatch(/^--tw-/);
        continue;
      }
      expect(context.slice(0, 2), node.prelude).toEqual(["@layer components", "@layer cloudhal"]);
    }
  });

  it("uses no !important", () => {
    expect(css).not.toContain("!important");
  });

  it("registers every --tw-* variable it reads with @property", () => {
    const registered = new Set(
      top.filter((n) => n.prelude.startsWith("@property ")).map((n) => n.prelude.slice(10)),
    );
    const reads = varReads(css, "--tw-");
    expect(reads.size).toBeGreaterThan(10);
    expect([...reads].filter((name) => !registered.has(name))).toEqual([]);
  });

  it("reads no Tailwind theme variable: they are resolved at compile time", () => {
    const reads = [...varReads(cloudhalText, "--")].filter(
      (name) => !name.startsWith("--ch-") && !name.startsWith("--tw-"),
    );
    expect(reads).toEqual([]);
  });

  it("resolves Tailwind's greys and white to the --ch-color-* roles, never literal colours", async () => {
    const starter = createRequire(path.resolve(here, "../../../starters/blog/package.json"));
    const theme = await readFile(starter.resolve("tailwindcss/theme.css"), "utf8");
    const remapped = new Set<string>();
    for (const [node] of walk(parseCss(theme))) {
      const name = node.kind === "decl" ? propertyOf(node) : "";
      if (name.startsWith("--color-zinc-"))
        for (const v of oklchValues(node.prelude)) remapped.add(v);
    }
    expect(remapped.size).toBe(11);
    expect(oklchValues(withoutVars(cloudhalText)).filter((v) => remapped.has(v))).toEqual([]);
    for (const [node] of walk(cloudhal?.children ?? [])) {
      if (node.kind !== "decl") continue;
      const value = withoutVars(node.prelude.slice(node.prelude.indexOf(":") + 1).toLowerCase());
      for (const token of value.split(/[\s,()]/))
        expect(["#fff", "#ffffff", "white"], node.prelude).not.toContain(token);
    }
    // `@apply … border-zinc-200 bg-white …` (the nav dropdown) reads the roles
    expect(cloudhalText).toContain("border-color: var(--ch-color-border);");
    expect(cloudhalText).toContain("background-color: var(--ch-color-surface-raised);");
  });
});
