/**
 * What a Weblate pull request into the `i18n` branch may change (issue #112, the guide §2):
 * existing translation files only, `i18n/<locale>/<file>.json` of a registered language other than
 * English, as plain files holding nested JSON with string values. Never English, the
 * descriptions, a new file, a deletion, a symlink or anything outside `i18n/`. Pure functions over
 * `git diff --raw -z` output and file contents, so the workflow checks the PR without running any
 * of its code.
 */

export interface RawChange {
  srcMode: string;
  dstMode: string;
  status: string;
  path: string;
}

/** `git diff --raw -z --no-renames` output → one entry per changed path. */
export function parseRawDiff(raw: string): RawChange[] {
  const parts = raw.split("\0");
  const out: RawChange[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const meta = parts[i] ?? "";
    if (!meta.startsWith(":")) continue;
    const [srcMode = "", dstMode = "", , , status = ""] = meta.slice(1).split(" ");
    out.push({ srcMode, dstMode, status, path: parts[i + 1] ?? "" });
  }
  return out;
}

/** The locale and file of an allowed path, or undefined. */
export function translationPath(path: string): { locale: string; file: string } | undefined {
  const parts = path.split("/");
  if (parts.length !== 3 || parts[0] !== "i18n") return undefined;
  const [, locale = "", name = ""] = parts;
  if (!/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(locale) || !name.endsWith(".json")) return undefined;
  const file = name.slice(0, -".json".length);
  return /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(file) ? { locale, file } : undefined;
}

/** Why each change is not allowed; empty when the PR may be merged into `i18n`. */
export function changeProblems(changes: RawChange[], locales: readonly string[]): string[] {
  const problems: string[] = [];
  if (changes.length === 0) problems.push("the pull request changes nothing");
  for (const c of changes) {
    const at = translationPath(c.path);
    if (!at) problems.push(`${c.path}: outside i18n/<locale>/<file>.json`);
    else if (at.locale === "en") problems.push(`${c.path}: English is edited on main only`);
    else if (!locales.includes(at.locale))
      problems.push(`${c.path}: ${at.locale} is not registered`);
    if (c.status !== "M")
      problems.push(`${c.path}: status ${c.status}, only modifications are allowed`);
    if (c.srcMode !== "100644" || c.dstMode !== "100644")
      problems.push(`${c.path}: mode ${c.srcMode} → ${c.dstMode}, only plain files are allowed`);
  }
  return problems;
}

/** The largest translation file accepted (the biggest catalog is under 1 MB). */
export const MAX_FILE_BYTES = 4 * 1024 * 1024;

/** Whether `text` is nested JSON whose leaves are all strings (what `pnpm i18n:import` reads). */
export function jsonProblem(path: string, text: string): string | undefined {
  if (text.length > MAX_FILE_BYTES) return `${path}: larger than ${MAX_FILE_BYTES} bytes`;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return `${path}: not JSON (${(error as Error).message})`;
  }
  const bad = (v: unknown): boolean =>
    typeof v === "string"
      ? false
      : v === null || typeof v !== "object" || Array.isArray(v) || Object.values(v).some(bad);
  return typeof value === "object" && !bad(value)
    ? undefined
    : `${path}: not nested JSON with string values`;
}

/** The generated catalog a non-English import may change: core, a namespace, the status pages or the kit. */
const IMPORT_PATHS: { prefix: string; name: (rest: string) => string | undefined }[] = [
  { prefix: "apps/studio/src/i18n/", name: (rest) => rest },
  {
    prefix: "apps/studio/src/i18n/lazy/",
    name: (rest) => {
      const dot = rest.indexOf(".");
      return dot > 0 && /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(rest.slice(0, dot))
        ? rest.slice(dot + 1)
        : undefined;
    },
  },
  { prefix: "packages/astro-renderer/src/status-strings/", name: (rest) => rest },
  { prefix: "packages/astro-renderer/src/kit-strings/", name: (rest) => rest },
];

/** The locale of a generated non-English catalog at `path`, or undefined. */
export function importedCatalog(path: string): string | undefined {
  for (const { prefix, name } of IMPORT_PATHS) {
    if (!path.startsWith(prefix)) continue;
    const rest = name(path.slice(prefix.length));
    if (!rest?.endsWith(".ts") || rest.includes("/")) continue;
    const locale = rest.slice(0, -".ts".length);
    if (/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(locale) && locale !== "en") return locale;
  }
  return undefined;
}

/**
 * Why the import patch may not be committed to main (empty: it may). Weblate's translations
 * only ever rewrite existing catalogs of registered languages; English, the registry, the
 * loaders, the status and kit catalog indexes, new or deleted files and anything else are refused.
 */
export function importProblems(changes: RawChange[], locales: readonly string[]): string[] {
  const problems: string[] = [];
  if (changes.length === 0) problems.push("the import changes nothing");
  for (const c of changes) {
    const locale = importedCatalog(c.path);
    if (!locale) problems.push(`${c.path}: not a generated non-English catalog`);
    else if (!locales.includes(locale)) problems.push(`${c.path}: ${locale} is not registered`);
    if (c.status !== "M")
      problems.push(`${c.path}: status ${c.status}, only modifications are allowed`);
    if (c.srcMode !== "100644" || c.dstMode !== "100644")
      problems.push(`${c.path}: mode ${c.srcMode} → ${c.dstMode}, only plain files are allowed`);
  }
  return problems;
}
