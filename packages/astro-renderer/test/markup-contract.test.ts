/**
 * RFC-0052 §3's styling contract, scanned in the sources:
 *
 * - rule 2: platform CSS writes a `[data-slot` selector only inside a surface or a kit part,
 *   `:where(.ch-surface, .ch-kit) [data-slot=…]` or `:where(.ch-kit)[data-slot=…]`, so a theme's
 *   own shadcn-style `data-slot` components are never styled by accident;
 * - rule 3: no `data-state` in the platform CSS, the runtime modules or the surface renderer,
 *   except the frozen v1 hook on the carousel's rotate button.
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { type CssNode, parseCss, splitSelectors } from "../../../scripts/platform-css/css-tree.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(here, "../src");
const PLATFORM = path.join(SRC, "styles/platform");

const SCOPES = [":where(.ch-surface, .ch-kit) [data-slot", ":where(.ch-kit)[data-slot"];

/** Every style rule's selectors, in nested blocks too. */
function* selectors(nodes: readonly CssNode[]): Generator<string> {
  for (const n of nodes) {
    if (n.kind === "rule") yield* splitSelectors(n.prelude);
    if (n.children) yield* selectors(n.children);
  }
}

/** The selectors with a `[data-slot` outside the two allowed scopes. */
function unscopedSlotSelectors(css: string): string[] {
  return [...selectors(parseCss(css))]
    .map((s) => s.replaceAll(/\s*,\s*/g, ", "))
    .filter((s) => s.includes("[data-slot") && !SCOPES.some((scope) => s.startsWith(scope)));
}

async function platformCss(): Promise<[string, string][]> {
  const files = (await readdir(PLATFORM)).filter((f) => f.endsWith(".css")).sort();
  return Promise.all(
    files.map(
      async (f): Promise<[string, string]> => [
        `styles/platform/${f}`,
        await readFile(path.join(PLATFORM, f), "utf8"),
      ],
    ),
  );
}

describe("scoped slot selectors (RFC-0052 §3 rule 2)", () => {
  it("allows exactly the surface and kit scopes", () => {
    const css = `
      :where(.ch-surface, .ch-kit) [data-slot="tabs"] > [data-slot="tabs-list"] { gap: 0 }
      :where(.ch-surface,.ch-kit) [data-slot="dialog"] { color: red }
      :where(.ch-kit)[data-slot="kit-header"] { color: red }
      @media (width > 40rem) { .ch-x, [data-slot="tabs"] { gap: 1px } }
      [data-slot="tabs"] { gap: 0 }
      .ch-surface [data-slot="tabs"] { gap: 0 }
      :where(.ch-kit) [data-slot="x"], :is(a) { gap: 0 }`;
    expect(unscopedSlotSelectors(css)).toEqual([
      '[data-slot="tabs"]',
      '[data-slot="tabs"]',
      '.ch-surface [data-slot="tabs"]',
      ':where(.ch-kit) [data-slot="x"]',
    ]);
  });

  it("finds no unscoped [data-slot selector in styles/platform/*.css", async () => {
    const found = (await platformCss()).flatMap(([file, css]) =>
      unscopedSlotSelectors(css).map((s) => `${file}: ${s}`),
    );
    expect(found).toEqual([]);
  });
});

/** The frozen v1 hook (RFC-0052 §3 rule 3): what each file may write just before `data-state`. */
const DATA_STATE_ALLOWED: Record<string, { before: string; count: number }> = {
  "styles/platform/carousel.css": { before: ".ch-carousel__rotate[", count: 2 },
  "runtime-src/carousel.ts": { before: 'rot.setAttribute("', count: 1 },
  "surfaces/primitives/carousel.ts": {
    before: 'data-ch-carousel="rotate" data-ch-pending ',
    count: 1,
  },
};

/**
 * The runtime modules' sources: every file in `src/` that declares a served `/_cloudhal/` path
 * (hand-written), and every module built from `runtime-src/` (RFC-0052 §7).
 */
async function moduleSources(): Promise<[string, string][]> {
  const out: [string, string][] = [];
  for (const f of (await readdir(SRC)).filter((f) => f.endsWith(".ts")).sort()) {
    const text = await readFile(path.join(SRC, f), "utf8");
    if (text.includes('path: "/_cloudhal/')) out.push([f, text]);
  }
  const built = path.resolve(SRC, "../runtime-src");
  for (const f of (await readdir(built)).filter((f) => f.endsWith(".ts")).sort())
    out.push([`runtime-src/${f}`, await readFile(path.join(built, f), "utf8")]);
  return out;
}

async function rendererSources(): Promise<[string, string][]> {
  const dir = path.join(SRC, "surfaces");
  const files = (await readdir(dir, { recursive: true })).filter((f) => f.endsWith(".ts")).sort();
  return Promise.all(
    files.map(
      async (f): Promise<[string, string]> => [
        `surfaces/${f.split(path.sep).join("/")}`,
        await readFile(path.join(dir, f), "utf8"),
      ],
    ),
  );
}

describe("no data-state (RFC-0052 §3 rule 3)", () => {
  it("appears only as the carousel rotate button's frozen v1 hook", async () => {
    const files = [
      ...(await platformCss()),
      ...(await moduleSources()),
      ...(await rendererSources()),
    ];
    expect(files.map(([f]) => f)).toEqual(expect.arrayContaining(Object.keys(DATA_STATE_ALLOWED)));
    const stray: string[] = [];
    const counts: Record<string, number> = {};
    for (const [file, text] of files) {
      const allowed = Object.hasOwn(DATA_STATE_ALLOWED, file)
        ? DATA_STATE_ALLOWED[file]
        : undefined;
      for (let at = text.indexOf("data-state"); at >= 0; at = text.indexOf("data-state", at + 1)) {
        if (allowed && text.slice(0, at).endsWith(allowed.before))
          counts[file] = (counts[file] ?? 0) + 1;
        else stray.push(`${file}: …${text.slice(Math.max(0, at - 40), at + 20)}…`);
      }
    }
    expect(stray).toEqual([]);
    expect(counts).toEqual(
      Object.fromEntries(Object.entries(DATA_STATE_ALLOWED).map(([f, a]) => [f, a.count])),
    );
  });
});
