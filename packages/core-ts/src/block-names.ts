/**
 * RFC-0051 §2 / ADR-0052: who may use which block name.
 *
 * - The four lowercase built-ins (`callout`, `button`, `embed`, `faq`) are frozen. Every later
 *   built-in is a PascalCase primitive or a block named `ch-<name>`, so Cloudhal never takes a name
 *   a theme may already use.
 * - A theme block named `ch-*`, or named like a built-in, is an error at `cloudhal deploy` and
 *   `cloudhal dev` (the CLI's checks; at run time the built-in wins, `block-conflicts.ts`).
 * - A theme block named like a lowercased primitive (`card` beside `Card`) is the `doctor` warning
 *   `block_name_shadows_primitive`; the frozen built-ins are exempt (`button` beside `Button`).
 * - `cloudhal blocks rename` moves stored content from one theme name to another
 *   (`block-rename/`), never from or to a built-in, a primitive or a `ch-` name.
 *
 * Stored names stay plain (D7): nothing here prefixes or rewrites a name on its own. Worker-safe.
 */
import { BLOCK_NAME, BUILT_IN_BLOCK_TYPES } from "./blocks.ts";
import { aliasOf } from "./surfaces/catalog/aliases.ts";
import { PRIMITIVES } from "./surfaces/catalog/index.ts";

/** The built-ins named before RFC-0051; no other built-in block goes without the prefix. */
export const FROZEN_BUILT_IN_BLOCKS: readonly string[] = ["callout", "button", "embed", "faq"];

/** Reserved for Cloudhal's built-in blocks. */
export const RESERVED_BLOCK_PREFIX = "ch-";

export const isReservedBlockName = (name: string): boolean =>
  name.startsWith(RESERVED_BLOCK_PREFIX);

/** Whether a built-in block may carry `name`: a frozen one, or `ch-<name>`. */
export const isBuiltInBlockName = (name: string): boolean =>
  FROZEN_BUILT_IN_BLOCKS.includes(name) ||
  (isReservedBlockName(name) &&
    BLOCK_NAME.test(name) &&
    name.length > RESERVED_BLOCK_PREFIX.length);

const BUILT_INS = new Set(BUILT_IN_BLOCK_TYPES.map((t) => t.name));
const PRIMITIVE_NAMES = new Set(PRIMITIVES.map((p) => p.name));
const BY_LOWER = new Map(PRIMITIVES.map((p) => [p.name.toLowerCase(), p.name]));

/** Whether `name` is one of this release's built-in block types. */
export const isBuiltInBlock = (name: string): boolean => BUILT_INS.has(name);

/** Whether `name` is a primitive (PascalCase, RFC-0020 §2). */
export const isPrimitiveName = (name: string): boolean => PRIMITIVE_NAMES.has(name);

/**
 * The primitive a lowercase block name shadows (`card` → `Card`), or whose alias it reads like
 * (`separator` → `Divider`, RFC-0054 §6); frozen built-ins never do.
 */
export function shadowedPrimitive(name: string): string | undefined {
  if (FROZEN_BUILT_IN_BLOCKS.includes(name)) return undefined;
  return BY_LOWER.get(name) ?? aliasOf(name)?.target;
}

/** One problem with a theme's block name. */
export interface BlockNameProblem {
  readonly name: string;
  readonly code: "block_name_reserved" | "block_name_built_in" | "block_name_shadows_primitive";
  readonly message: string;
  /** `block_name_shadows_primitive` only. */
  readonly primitive?: string;
}

/**
 * Problems with a theme's block type names: `errors` refuse `cloudhal deploy` and `cloudhal dev`,
 * `warnings` are `cloudhal doctor`'s `block_name_shadows_primitive`. In the order given.
 */
export function themeBlockNameProblems(names: readonly string[]): {
  errors: BlockNameProblem[];
  warnings: BlockNameProblem[];
} {
  const errors: BlockNameProblem[] = [];
  const warnings: BlockNameProblem[] = [];
  for (const name of names) {
    if (isReservedBlockName(name))
      errors.push({
        name,
        code: "block_name_reserved",
        message: `${name}: names starting with "${RESERVED_BLOCK_PREFIX}" are reserved for Cloudhal's built-in blocks (RFC-0051 §2); rename the type in src/blocks.ts and theme.ts, then move stored content with \`cloudhal blocks rename ${name} <new-name>\``,
      });
    else if (BUILT_INS.has(name))
      errors.push({
        name,
        code: "block_name_built_in",
        message: `${name}: a built-in block type has this name; rename the theme's type (restyle the built-in through \`blocks\` in theme.ts instead)`,
      });
    else {
      const primitive = shadowedPrimitive(name);
      if (primitive)
        warnings.push({
          name,
          code: "block_name_shadows_primitive",
          primitive,
          message: aliasOf(name)
            ? `${name} reads like ${aliasOf(name)?.alias}, which agents write for the primitive ${primitive}: the theme's block wins, so agents asking for a ${primitive} may get it`
            : `${name} reads like the primitive ${primitive}: agents and Studio may mix them up`,
        });
    }
  }
  return { errors, warnings };
}

/**
 * Why `cloudhal blocks rename <from> <to>` cannot run, or `undefined`. `declared` says whether the
 * theme (the registry the store checks against) declares a name as its own block type.
 */
export function blockRenameRefusal(
  from: string,
  to: string,
  declared: (name: string) => boolean,
): string | undefined {
  for (const [role, name] of [
    ["from", from],
    ["to", to],
  ] as const) {
    if (isPrimitiveName(name)) return `${name} is a primitive; only theme blocks are renamed`;
    if (!BLOCK_NAME.test(name))
      return `${role}: ${JSON.stringify(name)} is not a block name ([a-z][a-z0-9-]{1,40})`;
    if (isBuiltInBlock(name) || FROZEN_BUILT_IN_BLOCKS.includes(name))
      return `${name} is a built-in block; only theme blocks are renamed`;
  }
  if (from === to) return "from and to are the same name";
  if (isReservedBlockName(to))
    return `${to}: names starting with "${RESERVED_BLOCK_PREFIX}" are reserved for Cloudhal's built-in blocks`;
  if (!declared(to))
    return `the theme does not declare ${to}: add it to src/blocks.ts first (and deploy it before a --remote rename)`;
  return undefined;
}
