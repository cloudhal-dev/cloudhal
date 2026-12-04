/**
 * The translation exchange (ADR-0034): Studio's catalogs stay in the repo; translators (people on
 * a platform, or the `translate` skill) work on nested ICU JSON.
 *
 *   pnpm i18n:export [--out .i18n]             every language as `<out>/<locale>/<file>.json`,
 *                                              plus `<out>/descriptions.json` (English + notes)
 *   pnpm i18n:import [--out .i18n] [--locale de] [--no-check] [--report <file>]
 *                                              rewrites `src/i18n/<locale>.ts` and
 *                                              `lazy/<ns>.<locale>.ts` from the JSON, then runs
 *                                              the catalog tests. Every message is checked
 *                                              against English (`i18n-exchange/checks.ts`); a
 *                                              language with any problem is skipped whole and
 *                                              reported, the others are still written, and the
 *                                              run exits 3 (also for a folder in <out> that is
 *                                              no registered language). `--report` writes the
 *                                              Markdown summary.
 *   node scripts/i18n-exchange.ts check        fails if a non-English catalog was edited by hand
 *
 * `<file>` is `core` (the core catalog), a namespace, `status` (the renderer's status pages,
 * RFC-0043 §1.5, in `packages/astro-renderer/src/status-strings/`) or `kit` (the renderer's kit
 * words, RFC-0050 §3, in `packages/astro-renderer/src/kit-strings/`). Only `en.ts`,
 * `lazy/<ns>.en.ts`, `status-strings/en.ts` and `kit-strings/en.ts` are edited by hand: every
 * other catalog is generated and carries a hash of its messages, so a hand edit fails `check` (and
 * `test/i18n-messages.test.ts`).
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  LOCALE_LIST,
  LOCALE_REGISTRY,
  type Locale,
  type LocaleInfo,
} from "../apps/studio/src/i18n/locales.ts";
import { catalogEntries } from "./i18n-codemod/catalog-entries.ts";
import { clip, messageProblems } from "./i18n-exchange/checks.ts";
import {
  type ImportOutcome,
  PARTIAL_EXIT,
  reportOf,
  unregisteredFolders,
} from "./i18n-exchange/report.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const STUDIO = path.join(ROOT, "apps/studio");
const I18N = path.join(STUDIO, "src/i18n");
/**
 * The renderer's visitor-facing catalogs, the same flow with one file per language and an index
 * of every registered language: the status pages (RFC-0043 §1.5) and the kit's words (RFC-0050 §3).
 */
const RENDERER = {
  status: {
    dir: path.join(ROOT, "packages/astro-renderer/src/status-strings"),
    type: "StatusMessages",
    index: "STATUS_CATALOG",
    entry: "StatusCatalogEntry",
    what: "status page",
    noun: "status-page",
    source: "RFC-0043 §1.5",
  },
  kit: {
    dir: path.join(ROOT, "packages/astro-renderer/src/kit-strings"),
    type: "KitMessages",
    index: "KIT_CATALOG",
    entry: "KitCatalogEntry",
    what: "kit",
    noun: "kit",
    source: "RFC-0050 §3",
  },
} as const;
type RendererKind = keyof typeof RENDERER;
const RENDERER_KINDS = Object.keys(RENDERER) as RendererKind[];
type Tree = { [key: string]: string | Tree };

interface CatalogFile {
  name: string;
  file: string;
  ns?: string;
  kind: "core" | "lazy" | RendererKind;
}

const isRenderer = (kind: CatalogFile["kind"]): kind is RendererKind =>
  Object.hasOwn(RENDERER, kind);

/** Every catalog file of `locale`: `core`, each namespace, `status` and `kit`, with its path. */
function files(locale: string): CatalogFile[] {
  const lazy = readdirSync(path.join(I18N, "lazy"))
    .filter((f) => f.endsWith(`.${locale}.ts`))
    .map((f): CatalogFile => {
      const ns = f.slice(0, -`.${locale}.ts`.length);
      return { name: ns, file: path.join(I18N, "lazy", f), ns, kind: "lazy" };
    });
  return [
    { name: "core", file: path.join(I18N, `${locale}.ts`), kind: "core" },
    ...lazy,
    ...RENDERER_KINDS.map(
      (kind): CatalogFile => ({
        name: kind,
        file: path.join(RENDERER[kind].dir, `${locale}.ts`),
        kind,
      }),
    ),
  ];
}

/** Languages with catalogs on disk (export, check). */
const locales = () =>
  readdirSync(I18N)
    .filter((f) => /^[a-z]{2,3}(-[A-Za-z0-9]+)*\.ts$/.test(f) && !["locales.ts"].includes(f))
    .map((f) => f.slice(0, -3));
/** Registered languages (import): a new language has no catalogs until its first import. */
const registered = (): string[] => [...LOCALE_LIST];

/** A catalog module's messages, as written (Node loads the TypeScript; no compilation). */
async function load(file: string, english: boolean, ns?: string): Promise<Tree> {
  const mod = (await import(file)) as Record<string, Tree>;
  const tree = english && !ns ? mod.en : mod.messages;
  return (ns ? (tree as Tree)[ns] : tree) as Tree;
}

/** The hash a generated catalog carries: of its messages, in order. */
export const hashOf = (tree: Tree) =>
  createHash("sha256").update(JSON.stringify(tree)).digest("hex").slice(0, 16);

async function exportAll(out: string) {
  const descriptions: Record<string, { en: string; note?: string }> = {};
  for (const locale of locales()) {
    mkdirSync(path.join(out, locale), { recursive: true });
    for (const { name, file, ns } of files(locale)) {
      // a language registered after its last import has no status or kit catalog yet
      if (!existsSync(file)) continue;
      const tree = await load(file, locale === "en", ns);
      writeFileSync(path.join(out, locale, `${name}.json`), `${JSON.stringify(tree, null, 2)}\n`);
      if (locale !== "en") continue;
      for (const e of catalogEntries(readFileSync(file, "utf8")))
        descriptions[e.path] = { en: e.value, ...(e.comment ? { note: e.comment } : {}) };
    }
  }
  writeFileSync(path.join(out, "descriptions.json"), `${JSON.stringify(descriptions, null, 2)}\n`);
  console.log(`exported ${locales().join(", ")} to ${path.relative(ROOT, out)}`);
}

/**
 * `theirs` in English's key order; missing, extra or invalid messages are errors, and so is a
 * message that fails `messageProblems` (arguments, length, links: `i18n-exchange/checks.ts`).
 */
export function align(english: Tree, theirs: unknown, at: string, errors: string[]): Tree {
  const out: Tree = {};
  const other = (theirs && typeof theirs === "object" ? theirs : {}) as Record<string, unknown>;
  for (const [key, value] of Object.entries(english)) {
    const where = `${at}${key}`;
    if (typeof value === "string") {
      const t = Object.hasOwn(other, key) ? other[key] : undefined;
      if (typeof t !== "string") errors.push(`missing ${where}`);
      else {
        const problems = messageProblems(value, t);
        if (problems.length) errors.push(...problems.map((p) => `${where} ${p}`));
        else out[key] = t;
      }
    } else out[key] = align(value, other[key], `${where}.`, errors);
  }
  for (const key of Object.keys(other))
    if (!Object.hasOwn(english, key)) errors.push(`extra ${at}${clip(key)}`);
  return out;
}

const literal = (tree: Tree) =>
  JSON.stringify(tree, null, 2).replace(/^(\s*)"([A-Za-z_$][\w$]*)":/gm, "$1$2:");

/** The generated module for one catalog file, keeping what follows its messages (`dropped`). */
function render(
  locale: string,
  entry: CatalogFile,
  tree: Tree,
  previous: string | undefined,
): string {
  const ns = entry.ns;
  const extras = previous?.match(/\n\};\n([\s\S]*)$/)?.[1]?.trim();
  const body = ns ? { [ns]: tree } : tree;
  const kind = entry.kind;
  const what = ns ? `\`${ns}.*\`` : isRenderer(kind) ? RENDERER[kind].what : "core";
  const type = isRenderer(kind)
    ? {
        import: `import type { ${RENDERER[kind].type} } from "./en.ts";`,
        name: RENDERER[kind].type,
      }
    : ns
      ? {
          import: 'import type { NamespaceMessages } from "../namespaces.ts";',
          name: `NamespaceMessages<"${ns}">`,
        }
      : { import: 'import type { Messages } from "./en.ts";', name: "Messages" };
  const head = [
    `// Generated by \`pnpm i18n:import\` (ADR-0034): ${locale} ${what} messages.`,
    "// Do not edit: change the translation file and import it; only English is edited here.",
    `// hash: ${hashOf(tree)}`,
    type.import,
    "",
    `export const messages: ${type.name} = ${literal(body)};`,
  ];
  return `${head.join("\n")}\n${extras ? `\n${extras}\n` : ""}`;
}

/** Where `locale`'s generated catalog for `entry` is written. */
function targetOf(locale: string, entry: CatalogFile): string {
  if (isRenderer(entry.kind)) return path.join(RENDERER[entry.kind].dir, `${locale}.ts`);
  if (entry.ns) return path.join(I18N, "lazy", `${entry.ns}.${locale}.ts`);
  return path.join(I18N, `${locale}.ts`);
}

/**
 * A renderer catalog's index (RFC-0043 §1.5, RFC-0050 §3): every registered language's messages
 * with its writing direction and `Intl` tag from the registry, so a language added to Studio
 * reaches the site Worker with its first import and nothing is wired by hand.
 */
function rendererCatalogModule(kind: RendererKind): string {
  const { type, index, entry, noun, source } = RENDERER[kind];
  const ident = (l: string) => l.replace(/-/g, "_");
  const entries = registered().map((l) => {
    const info: LocaleInfo = LOCALE_REGISTRY[l as Locale];
    const intl = info.intl ? `, intl: "${info.intl}"` : "";
    return `  "${l}": { messages: ${l === "en" ? "en" : ident(l)}, dir: "${info.dir}"${intl} },`;
  });
  // in Biome's import order, so the generated file passes `pnpm lint` as written
  const imports = [...registered()]
    .sort((a, b) => a.localeCompare(b, "en"))
    .map((l) =>
      l === "en"
        ? `import { en, type ${type} } from "./en.ts";`
        : `import { messages as ${ident(l)} } from "./${l}.ts";`,
    );
  return [
    `// Generated by \`pnpm i18n:import\` (ADR-0034, ${source}): every registered language's`,
    `// ${noun} messages with its writing direction and \`Intl\` tag from Studio's locale registry.`,
    "// Do not edit: add a language to `apps/studio/src/i18n/locales.ts` and import its catalogs.",
    "",
    ...imports,
    "",
    `export interface ${entry} {`,
    `  readonly messages: ${type};`,
    '  readonly dir: "ltr" | "rtl";',
    "  /** The tag `Intl` formats with when it differs from the locale (Western digits, ADR-0033). */",
    "  readonly intl?: string;",
    "}",
    "",
    `export const ${index}: Readonly<Record<string, ${entry}>> = {`,
    ...entries,
    "};",
    "",
  ].join("\n");
}

/** Where `locale`'s lazy namespaces load from, kept out of the first load (`namespaces.ts`). */
const loaderModule = (locale: string) =>
  [
    `// Generated by \`pnpm i18n:import\` (ADR-0034): ${locale}'s lazy namespaces, loaded with its core`,
    "// catalog only when Studio shows the language, so the first load does not grow per language.",
    'import type { Loader } from "../namespaces.ts";',
    "",
    `export const loaders: Record<string, Loader> = import.meta.glob<Awaited<ReturnType<Loader>>>("../lazy/*.${locale}.ts");`,
    "",
  ].join("\n");

/** One language's catalogs from `out`, rendered; or why none of them may be written. */
async function importLocale(
  locale: string,
  out: string,
): Promise<{ rendered: [string, string][]; errors: string[] }> {
  const errors: string[] = [];
  const rendered: [string, string][] = [];
  for (const entry of files("en")) {
    const { name, file, ns } = entry;
    const english = await load(file, true, ns);
    const json = path.join(out, locale, `${name}.json`);
    if (!existsSync(json)) {
      errors.push(`no ${path.relative(ROOT, json)}`);
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(json, "utf8"));
    } catch (error) {
      errors.push(`${path.relative(ROOT, json)} is not JSON: ${clip((error as Error).message)}`);
      continue;
    }
    const tree = align(english, parsed, ns ? `${ns}.` : "", errors);
    const target = targetOf(locale, entry);
    const previous = existsSync(target) ? readFileSync(target, "utf8") : undefined;
    rendered.push([target, render(locale, entry, tree, previous)]);
  }
  rendered.push([path.join(I18N, "loaders", `${locale}.ts`), loaderModule(locale)]);
  return { rendered, errors };
}

async function importAll(
  out: string,
  options: { only?: string | undefined; check: boolean; report?: string | undefined },
): Promise<ImportOutcome> {
  const outcome: ImportOutcome = {
    imported: [],
    skipped: [],
    unregistered: unregisteredFolders(out, registered()),
  };
  if (options.only && !registered().includes(options.only))
    outcome.unregistered = [...new Set([...outcome.unregistered, options.only])];
  const written: string[] = [];
  for (const locale of registered().filter(
    (l) => l !== "en" && (!options.only || l === options.only),
  )) {
    const { rendered, errors } = await importLocale(locale, out);
    if (errors.length) {
      outcome.skipped.push({ locale, errors });
      continue;
    }
    mkdirSync(path.join(I18N, "loaders"), { recursive: true });
    for (const [target, text] of rendered) writeFileSync(target, text);
    written.push(...rendered.map(([t]) => t));
    outcome.imported.push(locale);
  }
  if (written.length) {
    for (const kind of RENDERER_KINDS) {
      const catalog = path.join(RENDERER[kind].dir, "catalog.ts");
      writeFileSync(catalog, rendererCatalogModule(kind));
      written.push(catalog);
    }
    execFileSync("pnpm", ["exec", "biome", "format", "--write", ...written], {
      cwd: ROOT,
      stdio: "ignore",
    });
  }
  console.log(
    `imported ${written.length} catalog files (${outcome.imported.join(", ") || "none"})`,
  );
  for (const { locale, errors } of outcome.skipped)
    console.error(`${locale}: skipped, nothing written\n  ${errors.join("\n  ")}`);
  if (outcome.unregistered.length)
    console.error(`not registered, not imported: ${outcome.unregistered.join(", ")}`);
  if (options.report) writeFileSync(options.report, reportOf(outcome));
  if (options.check && written.length)
    execFileSync(
      "pnpm",
      ["exec", "vitest", "run", "test/i18n.test.tsx", "test/i18n-messages.test.ts"],
      {
        cwd: STUDIO,
        stdio: "inherit",
      },
    );
  return outcome;
}

/** Non-English catalogs whose messages no longer match their hash (edited by hand). */
export async function handEdited(): Promise<string[]> {
  const out: string[] = [];
  for (const locale of locales().filter((l) => l !== "en"))
    for (const { file, ns } of files(locale)) {
      if (!existsSync(file)) continue;
      const hash = readFileSync(file, "utf8").match(/^\/\/ hash: ([0-9a-f]+)$/m)?.[1];
      const tree = await load(file, false, ns);
      if (hash !== hashOf(tree)) out.push(path.relative(ROOT, file));
    }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command] = process.argv.slice(2);
  const arg = (name: string) => {
    const i = process.argv.indexOf(`--${name}`);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  const out = path.resolve(ROOT, arg("out") ?? ".i18n");
  if (command === "export") await exportAll(out);
  else if (command === "import") {
    const outcome = await importAll(out, {
      only: arg("locale"),
      check: !process.argv.includes("--no-check"),
      report: arg("report"),
    });
    // the other languages are written; a skipped one or a stray folder still fails the run
    if (outcome.skipped.length || outcome.unregistered.length) {
      console.error(
        `Not imported: ${[...outcome.skipped.map((s) => s.locale), ...outcome.unregistered].join(", ")}`,
      );
      process.exitCode = PARTIAL_EXIT;
    }
  } else if (command === "check") {
    const edited = await handEdited();
    if (edited.length) {
      console.error(
        `Edited by hand (only English is): ${edited.join(", ")}\n` +
          "Change the translation file and run `pnpm i18n:import` (ADR-0034, DESIGN.md §1).",
      );
      process.exit(1);
    }
  } else {
    console.error("usage: i18n-exchange.ts export | import | check [--out .i18n] [--locale xx]");
    process.exit(2);
  }
}
