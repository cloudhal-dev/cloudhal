/**
 * The theme's block types (RFC-0015 §6): `src/blocks.ts` in the project, pure data exported as
 * `blockTypes` (type imports only, so it loads without the project's dependencies). `cloudhal studio`, `mcp` and `deploy` load it so the
 * store validates, Studio offers and agents list the theme's types next to the built-ins.
 */
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { themeBlockNameProblems } from "@cloudhal/core-ts/block-names";
import {
  type BlockRegistry,
  type BlockType,
  BlockTypeError,
  checkPropsSchema,
  createBlockRegistry,
  type PropsSchema,
} from "@cloudhal/core-ts/blocks";
import { DESIGN_MAX_LENGTH } from "@cloudhal/core-ts/design";

/** Where a project declares its block types. */
export const BLOCK_TYPES_FILE = path.join("src", "blocks.ts");
/** Where a theme declares its design settings (RFC-0017 §1). */
export const THEME_SETTINGS_FILE = path.join("src", "settings.ts");
/** Where a theme writes its design rules for agents (RFC-0021 §1). */
export const THEME_DESIGN_FILE = path.join("src", "DESIGN.md");

const exists = (file: string) =>
  stat(file).then(
    (s) => s.isFile(),
    () => false,
  );

/** The theme's file, when the project has one. */
export async function blockTypesFile(projectDir: string): Promise<string | undefined> {
  const file = path.join(projectDir, BLOCK_TYPES_FILE);
  return (await exists(file)) ? file : undefined;
}

/** The theme's settings file, when the project has one. */
export async function themeSettingsFile(projectDir: string): Promise<string | undefined> {
  const file = path.join(projectDir, THEME_SETTINGS_FILE);
  return (await exists(file)) ? file : undefined;
}

/** The theme's DESIGN.md, when it ships one (RFC-0021 §1). */
export async function themeDesignFile(projectDir: string): Promise<string | undefined> {
  const file = path.join(projectDir, THEME_DESIGN_FILE);
  return (await exists(file)) ? file : undefined;
}

/** The theme's DESIGN.md text, cut at the site rules' limit; `undefined` when there is none. */
export async function loadThemeDesign(projectDir: string): Promise<string | undefined> {
  const file = await themeDesignFile(projectDir);
  if (!file) return undefined;
  const text = (await readFile(file, "utf8")).trim();
  return text ? text.slice(0, DESIGN_MAX_LENGTH) : undefined;
}

/** A project file's exports, naming the file when it does not load. */
async function importData(file: string, name: string): Promise<Record<string, unknown>> {
  try {
    return (await import(pathToFileURL(file).href)) as Record<string, unknown>;
  } catch (e) {
    throw new Error(
      `${name}: ${(e as Error).message}. Keep the file data only, with type imports only (\`import type\`).`,
    );
  }
}

/**
 * The theme's design settings schema (`src/settings.ts` → `themeSettings`), checked against the
 * props subset; `undefined` when the theme declares none.
 */
export async function loadThemeSettings(projectDir: string): Promise<PropsSchema | undefined> {
  const file = await themeSettingsFile(projectDir);
  if (!file) return undefined;
  const { themeSettings } = await importData(file, THEME_SETTINGS_FILE);
  const issues = checkPropsSchema(themeSettings);
  if (issues.length)
    throw new Error(
      `${THEME_SETTINGS_FILE}: themeSettings ${issues.map((i) => `${i.path || "(root)"}: ${i.message}`).join("; ")}`,
    );
  return themeSettings as PropsSchema;
}

/** The theme's `blockTypes` as written (unchecked); `undefined` without a `src/blocks.ts`. */
export async function loadThemeBlockTypes(projectDir: string): Promise<BlockType[] | undefined> {
  const file = await blockTypesFile(projectDir);
  if (!file) return undefined;
  const mod = (await importData(file, BLOCK_TYPES_FILE)) as { blockTypes?: unknown };
  if (!Array.isArray(mod.blockTypes))
    throw new Error(`${BLOCK_TYPES_FILE}: export \`blockTypes\` (defineBlockTypes([...]))`);
  return mod.blockTypes as BlockType[];
}

/**
 * RFC-0051 §2: refuses a theme block named `ch-*` (reserved for built-ins) or like a built-in,
 * naming the file and the way out (`cloudhal blocks rename`). `cloudhal deploy` and `cloudhal dev`
 * run it; at run time the built-in would win instead.
 */
export function assertThemeBlockNames(types: readonly BlockType[]): void {
  const names = types.map((t) => (typeof t?.name === "string" ? t.name : ""));
  const { errors } = themeBlockNameProblems(names.filter(Boolean));
  if (errors.length)
    throw new Error(`${BLOCK_TYPES_FILE}: ${errors.map((e) => e.message).join("; ")}`);
}

export interface LoadBlockRegistryOptions {
  /**
   * `cloudhal deploy` and `cloudhal dev`: refuse reserved and built-in names (RFC-0051 §2).
   * Without it (`studio`, `mcp`, `info`, `blocks rename`) such a type loses to the built-in and is
   * logged, as on a deployed site.
   */
  readonly strict?: boolean;
}

/**
 * The deployment's registry: the built-ins and the theme's types, checked (names, the props
 * subset, examples against their own schema). Throws with every problem listed, naming the file.
 */
export async function loadBlockRegistry(
  projectDir: string,
  options: LoadBlockRegistryOptions = {},
): Promise<BlockRegistry> {
  const types = await loadThemeBlockTypes(projectDir);
  if (!types) return createBlockRegistry();
  if (options.strict) assertThemeBlockNames(types);
  try {
    return createBlockRegistry(types);
  } catch (e) {
    if (e instanceof BlockTypeError) throw new Error(`${BLOCK_TYPES_FILE}: ${e.issues.join("; ")}`);
    throw e;
  }
}
