/**
 * RFC-0051 §1's compat gate, as pure functions: `catalogGolden` takes the catalog as it is now
 * (names, wording-free prop schemas, limits, icons, actions, binding functions, rule hashes) and
 * `compareGolden` lists what changed since the committed golden file
 * (`packages/core-ts/catalog-golden.json`). `scripts/catalog-compat.ts` reads and writes the file
 * and hashes the rule sources; nothing at runtime imports this module or the file (it is not in
 * the package's exports).
 *
 * Breaking (needs a new major of `CATALOG_VERSION`): a removed component, prop, icon, action or
 * function; a narrowed type, enum, range or child rule; a newly required prop; a place removed from
 * `where` (adding one widens); a lowered limit; a stable entry made experimental. An entry that was `experimental` may change
 * in a minor. Invalid whatever the version: a version older than the golden one, and a new entry
 * whose `since` is not after the golden version (and at most the current one). Unpinned: a
 * changed hash of `HASHED_SOURCES`, which fails until `--update` puts it in front of a reviewer.
 * The `markup` and `runtime` sections (RFC-0052 §4) are diffed in `compat-markup.ts`.
 */
import { BLOCK_LIMITS, BUILT_IN_BLOCK_TYPES } from "../../blocks.ts";
import { ICON_NAMES } from "../../icon-names.ts";
import { SURFACE_FUNCTIONS } from "../bindings/values.ts";
import { SURFACE_LIMITS } from "../shared.ts";
import {
  diffMarkup,
  diffRuntime,
  type GoldenMarkup,
  type GoldenRuntime,
  markupGolden,
  runtimeGolden,
} from "./compat-markup.ts";
import { diffChildren, diffObject } from "./compat-schema.ts";
import { PRIMITIVES } from "./index.ts";
import { SURFACE_ACTIONS } from "./props.ts";
import {
  BUILT_IN_BLOCK_META,
  CATALOG_VERSION,
  type CatalogEntryMeta,
  catalogMajor,
  compareCatalogVersions,
  PRIMITIVE_META,
} from "./version.ts";

type Json = Record<string, unknown>;

export interface GoldenEntry extends CatalogEntryMeta {
  /** Primitives: the child rule. */
  readonly children?: "none" | "any" | readonly string[];
  /** Built-in blocks: where they may appear, and whether they wrap markdown. */
  readonly where?: readonly string[];
  readonly content?: "markdown" | "none";
  /** The props schema without `title`, `description` and `x-labels`. */
  readonly props: Json;
}

export interface CatalogGolden {
  readonly $comment: string;
  readonly catalogVersion: string;
  readonly primitives: Readonly<Record<string, GoldenEntry>>;
  readonly blocks: Readonly<Record<string, GoldenEntry>>;
  readonly limits: {
    readonly surface: Readonly<Record<string, number>>;
    readonly block: Readonly<Record<string, number>>;
  };
  readonly icons: readonly string[];
  readonly actions: readonly string[];
  readonly functions: readonly string[];
  /** Repo-relative path → SHA-256 (hex) of the file, CRLF read as LF. */
  readonly hashes: Readonly<Record<string, string>>;
  /** RFC-0052 §4: each primitive's parts per markup version (absent in golden files before P2). */
  readonly markup?: GoldenMarkup;
  /** RFC-0052 §4: the served runtime modules (absent in golden files before P2). */
  readonly runtime?: GoldenRuntime;
}

/** The sources whose rules the gate cannot diff, only pin: a change needs a reviewed update. */
export const HASHED_SOURCES = [
  "packages/core-ts/src/surfaces/checks/rules.ts",
  "packages/core-ts/src/surfaces/checks/carousel.ts",
] as const;

const WORDING = new Set(["title", "description", "x-labels"]);

/** A prop schema without its wording, keys sorted, so translations and copy edits never diff. */
export function stripWording(s: unknown): unknown {
  if (Array.isArray(s)) return s.map(stripWording);
  if (typeof s !== "object" || s === null) return s;
  const out: Json = {};
  for (const key of Object.keys(s).sort()) {
    if (WORDING.has(key)) continue;
    const v = (s as Json)[key];
    // `properties` is a map of prop names (a prop may be called `title`): keep every key.
    out[key] =
      key === "properties" && typeof v === "object" && v !== null
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, stripWording((v as Json)[k])]),
          )
        : stripWording(v);
  }
  return out;
}

function metaOf(table: Readonly<Record<string, CatalogEntryMeta>>, name: string): CatalogEntryMeta {
  const meta = Object.hasOwn(table, name) ? table[name] : undefined;
  if (!meta) throw new Error(`catalog entry ${name} has no since/stability in catalog/version.ts`);
  return {
    since: meta.since,
    stability: meta.stability,
    ...(meta.deprecated ? { deprecated: meta.deprecated } : {}),
  };
}

const sortedRecord = <T>(entries: [string, T][]): Record<string, T> =>
  Object.fromEntries(entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/** The catalog as it is now, with the given hashes of `HASHED_SOURCES`. */
export function catalogGolden(hashes: Readonly<Record<string, string>>): CatalogGolden {
  for (const name of [...Object.keys(PRIMITIVE_META), ...Object.keys(BUILT_IN_BLOCK_META)])
    if (
      !PRIMITIVES.some((p) => p.name === name) &&
      !BUILT_IN_BLOCK_TYPES.some((t) => t.name === name)
    )
      throw new Error(`catalog/version.ts has metadata for ${name}, which is not in the catalog`);
  return {
    $comment:
      "RFC-0051 §1: the released catalog, checked by `node scripts/catalog-compat.ts --check` in `pnpm check`. Generated by `--update` (run by the release version-script); edit catalog/version.ts, not this file.",
    catalogVersion: CATALOG_VERSION,
    primitives: sortedRecord(
      PRIMITIVES.map((p) => [
        p.name,
        {
          ...metaOf(PRIMITIVE_META, p.name),
          children: p.children,
          props: stripWording(p.props) as Json,
        },
      ]),
    ),
    blocks: sortedRecord(
      BUILT_IN_BLOCK_TYPES.map((t) => [
        t.name,
        {
          ...metaOf(BUILT_IN_BLOCK_META, t.name),
          where: [...t.where].sort(),
          content: t.content ?? "none",
          props: stripWording(t.props) as Json,
        },
      ]),
    ),
    limits: { surface: { ...SURFACE_LIMITS }, block: { ...BLOCK_LIMITS } },
    icons: [...ICON_NAMES].sort(),
    actions: [...SURFACE_ACTIONS].sort(),
    functions: [...SURFACE_FUNCTIONS].sort(),
    hashes: sortedRecord(Object.entries(hashes)),
    markup: markupGolden(),
    runtime: runtimeGolden(),
  };
}

export interface CompatReport {
  /** Breaking changes: allowed only with a new major. */
  readonly breaking: readonly string[];
  /** Always fail, and `--update` refuses them too: a bad or older version, a new entry's `since`. */
  readonly invalid: readonly string[];
  /** Changed or new rule hashes: fail until `--update` pins them in a reviewed golden file. */
  readonly unpinned: readonly string[];
  /** Whether `CATALOG_VERSION`'s major is above the golden file's. */
  readonly majorBumped: boolean;
  /** Nothing invalid or unpinned, and no breaking change unless the major was bumped. */
  readonly ok: boolean;
}

interface Findings {
  readonly breaking: string[];
  readonly invalid: string[];
  /** The golden file's version and the current one. */
  readonly from: string;
  readonly to: string;
}

/** A new entry's `since` is after the golden version and at most the current one. */
function checkSince(at: string, since: string, f: Findings): void {
  const ok = (() => {
    try {
      return compareCatalogVersions(since, f.from) > 0 && compareCatalogVersions(since, f.to) <= 0;
    } catch {
      return false;
    }
  })();
  if (!ok)
    f.invalid.push(
      `${at}: new, so since must be after ${f.from} and at most ${f.to} (it is ${since})`,
    );
}

function diffEntries(
  kind: "primitive" | "block",
  old: Readonly<Record<string, GoldenEntry>>,
  next: Readonly<Record<string, GoldenEntry>>,
  f: Findings,
): void {
  const { breaking } = f;
  for (const [name, was] of Object.entries(old)) {
    if (was.stability === "experimental") continue; // may change in a minor
    const at = `${kind} ${name}`;
    const now = Object.hasOwn(next, name) ? next[name] : undefined;
    if (!now) {
      breaking.push(`${at}: removed`);
      continue;
    }
    if (now.stability === "experimental") breaking.push(`${at}: stable made experimental`);
    diffObject(was.props, now.props, name, breaking);
    diffChildren(was.children, now.children, name, breaking);
    const lost = (was.where ?? []).filter((w) => !(now.where ?? []).includes(w));
    if (lost.length > 0) breaking.push(`${at}: no longer allowed in ${lost.join("+")}`);
    if (was.content === "markdown" && now.content !== "markdown")
      breaking.push(`${at}: no longer wraps markdown`);
  }
  for (const [name, now] of Object.entries(next))
    if (!Object.hasOwn(old, name)) checkSince(`${kind} ${name}`, now.since, f);
}

function diffLimits(
  name: string,
  old: Readonly<Record<string, number>>,
  next: Readonly<Record<string, number>>,
  out: string[],
): void {
  for (const [key, was] of Object.entries(old)) {
    const now = Object.hasOwn(next, key) ? next[key] : undefined;
    if (now === undefined) out.push(`${name}.${key}: removed`);
    else if (now < was) out.push(`${name}.${key}: lowered from ${was} to ${now}`);
  }
}

function diffList(name: string, old: readonly string[], next: readonly string[], out: string[]) {
  const kept = new Set(next);
  const gone = old.filter((v) => !kept.has(v));
  if (gone.length) out.push(`${name}: removed ${gone.join(", ")}`);
}

function diffHashes(old: CatalogGolden["hashes"], next: CatalogGolden["hashes"]): string[] {
  const out: string[] = [];
  for (const [file, hash] of Object.entries(old))
    if (next[file] !== hash)
      out.push(
        `${file}: its rules changed (sha-256 ${hash.slice(0, 12)}… → ${next[file]?.slice(0, 12) ?? "missing"}…)`,
      );
  for (const file of Object.keys(next))
    if (!Object.hasOwn(old, file)) out.push(`${file}: not pinned in the golden file yet`);
  return out;
}

/** What changed from the golden file `old` to the catalog `next` (both from `catalogGolden`). */
export function compareGolden(old: CatalogGolden, next: CatalogGolden): CompatReport {
  const f: Findings = {
    breaking: [],
    invalid: [],
    from: old.catalogVersion,
    to: next.catalogVersion,
  };
  try {
    if (compareCatalogVersions(f.to, f.from) < 0)
      f.invalid.push(`CATALOG_VERSION ${f.to} is older than the golden ${f.from}`);
  } catch (e) {
    f.invalid.push((e as Error).message);
  }
  if (!f.invalid.length) {
    diffEntries("primitive", old.primitives, next.primitives, f);
    diffEntries("block", old.blocks, next.blocks, f);
  }
  diffLimits("SURFACE_LIMITS", old.limits.surface, next.limits.surface, f.breaking);
  diffLimits("BLOCK_LIMITS", old.limits.block, next.limits.block, f.breaking);
  diffList("icons", old.icons, next.icons, f.breaking);
  diffList("SURFACE_ACTIONS", old.actions, next.actions, f.breaking);
  diffList("SURFACE_FUNCTIONS", old.functions, next.functions, f.breaking);
  const stability = (name: string) =>
    Object.hasOwn(old.primitives, name) ? old.primitives[name]?.stability : undefined;
  diffMarkup(old.markup, next.markup ?? { versions: [] }, stability, f.breaking);
  diffRuntime(old.runtime, next.runtime ?? {}, f.breaking);
  const unpinned = diffHashes(old.hashes, next.hashes);
  const majorBumped = catalogMajor(f.to) > catalogMajor(f.from);
  return {
    breaking: f.breaking,
    invalid: f.invalid,
    unpinned,
    majorBumped,
    ok: !f.invalid.length && !unpinned.length && (!f.breaking.length || majorBumped),
  };
}
