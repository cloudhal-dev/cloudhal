/**
 * RFC-0051 §3's case table for the names a write uses fresh (`uses.ts`), against the catalog of the
 * renderer serving the site (`siteCatalogOf`):
 *
 * - a primitive or built-in block this release has but the site's renderer does not (its catalog
 *   version is older than the entry's `since`, or its manifest does not list the primitive):
 *   `unsupported`, refused 409 `catalog_unsupported` (deploying the site Worker fixes it);
 * - a name no registry for the site knows, or a primitive the site's theme omits: `unknown`,
 *   refused 422 `unknown_component`, both with the nearest names the site does know;
 * - an experimental or deprecated entry: saved, with a warning.
 *
 * Names kept from the stored node are not judged (invariant 3). `meta` is the catalog's side
 * tables; tests pass their own. Pure and Worker-safe.
 */
import {
  type IssueReason,
  type NeedsPerson,
  namedWithWhy,
  needsPerson,
  rankAlternatives,
} from "../messages.ts";
import { PRIMITIVES } from "./index.ts";
import { CATALOG_MIGRATIONS, type CatalogMigrations, removedEntry } from "./removed.ts";
import type { SiteCatalog } from "./support.ts";
import type { CatalogUse } from "./uses.ts";
import {
  BUILT_IN_BLOCK_META,
  type CatalogEntryMeta,
  compareCatalogVersions,
  PRIMITIVE_META,
} from "./version.ts";

/** The catalog's side tables (`version.ts`, `removed.ts`). */
export interface CatalogMeta {
  readonly primitives: Readonly<Record<string, CatalogEntryMeta>>;
  readonly blocks: Readonly<Record<string, CatalogEntryMeta>>;
  readonly tables: CatalogMigrations;
}

export const CATALOG_META: CatalogMeta = Object.freeze({
  primitives: PRIMITIVE_META,
  blocks: BUILT_IN_BLOCK_META,
  tables: CATALOG_MIGRATIONS,
});

/** A refused name, with the names to use instead as data (UI SDK's agent errors). */
export interface CatalogFinding {
  readonly path: string;
  readonly name: string;
  readonly message: string;
  /**
   * The nearest names this site knows, ranked by intent (RFC-0054 §5): a removed entry's
   * replacement, an alias's target, `suggestFor` matches, then edit distance.
   */
  readonly alternatives: string[];
  /** `unsupported`: the catalog version that added it, when that is why. */
  readonly since?: string;
  readonly reason?: IssueReason;
  /** Unsupported, or omitted by the theme: a person's step fixes it (RFC-0054 §5). */
  readonly needsPerson?: NeedsPerson;
}

/** An experimental or deprecated entry written: saved, and said so. */
export interface CatalogWarning {
  readonly path: string;
  readonly name: string;
  readonly stability: "experimental" | "deprecated";
  readonly replacement?: string;
  readonly message: string;
}

export interface CatalogVerdict {
  readonly unsupported: CatalogFinding[];
  readonly unknown: CatalogFinding[];
  readonly warnings: CatalogWarning[];
}

const own = <T>(table: Readonly<Record<string, T>>, name: string): T | undefined =>
  Object.hasOwn(table, name) ? table[name] : undefined;

/** The names this site offers for a use of `kind` (none it would refuse), once per kind. */
function offered(site: SiteCatalog, meta: CatalogMeta) {
  const cache = new Map<CatalogUse["kind"], string[]>();
  const omit = new Set(site.omit);
  const usable = (table: Readonly<Record<string, CatalogEntryMeta>>) => (n: string) => {
    const m = own(table, n);
    return !m || compareCatalogVersions(m.since, site.version) <= 0;
  };
  return (kind: CatalogUse["kind"]): string[] => {
    let names = cache.get(kind);
    if (!names) {
      const where = kind === "directive" ? "body" : "section";
      const blocks = site.blocks
        .list(where)
        .map((t) => t.name)
        .filter(usable(meta.blocks));
      const primitives = PRIMITIVES.map((p) => p.name).filter(
        (n) => !omit.has(n) && usable(meta.primitives)(n),
      );
      names = kind === "component" ? [...primitives, ...blocks] : blocks;
      cache.set(kind, names);
    }
    return names;
  };
}

/** Judges the fresh uses of a write (see the module comment). */
export function judgeUses(
  uses: readonly CatalogUse[],
  site: SiteCatalog,
  meta: CatalogMeta = CATALOG_META,
): CatalogVerdict {
  const verdict: CatalogVerdict = { unsupported: [], unknown: [], warnings: [] };
  const names = offered(site, meta);
  const alternatives = (u: CatalogUse) =>
    rankAlternatives(u.name, names(u.kind), removedEntry(u.name, meta.tables)?.replacement);
  const classify = classifier(site, meta);
  for (const u of uses) {
    if (!u.fresh) continue;
    const found = classify(u);
    if (found.state === "unsupported")
      verdict.unsupported.push(unsupportedFinding(u, found.since, site, alternatives(u)));
    else if (found.state === "unknown")
      verdict.unknown.push(unknownFinding(u, found.omitted === true, alternatives(u)));
    else if (found.stability !== "stable")
      verdict.warnings.push(warning(u, found.stability, found.replacement));
  }
  return verdict;
}

function unsupportedFinding(
  u: CatalogUse,
  since: string | undefined,
  site: SiteCatalog,
  alternatives: string[],
): CatalogFinding {
  return {
    path: u.path,
    name: u.name,
    message: since
      ? `"${u.name}" arrived in catalog ${since}; this site's renderer draws catalog ${site.version}`
      : `this site's renderer does not draw "${u.name}"`,
    alternatives,
    ...(since ? { since } : {}),
    needsPerson: needsPerson("catalog_unsupported"),
  };
}

function unknownFinding(u: CatalogUse, omitted: boolean, alternatives: string[]): CatalogFinding {
  const what = omitted
    ? `"${u.name}" is a primitive this site's theme does not draw`
    : `"${u.name}" is not a ${u.kind === "component" ? "component" : "block type"} this site knows`;
  const list = u.kind === "component" ? "get_catalog" : "list_block_types";
  return {
    path: u.path,
    name: u.name,
    message: `${what}. Closest: ${namedWithWhy(alternatives) || "none"}; ${list} lists them all`,
    alternatives,
    reason: "unknown_component",
    ...(omitted ? { needsPerson: needsPerson("omitted_by_theme") } : {}),
  };
}

function warning(
  u: CatalogUse,
  stability: "experimental" | "deprecated",
  replacement: string | undefined,
): CatalogWarning {
  const message = replacement
    ? `"${u.name}" is deprecated; use "${replacement}" instead`
    : stability === "deprecated"
      ? `"${u.name}" is deprecated; prefer a stable component`
      : `"${u.name}" is experimental and may change in a minor release; prefer a stable component`;
  return {
    path: u.path,
    name: u.name,
    stability,
    ...(replacement ? { replacement } : {}),
    message,
  };
}

type Found =
  | { state: "unsupported"; since?: string }
  | { state: "unknown"; omitted?: boolean }
  | { state: "known"; stability: "stable" | "experimental" | "deprecated"; replacement?: string };

/** What one use's name is on this site. */
function classifier(site: SiteCatalog, meta: CatalogMeta): (u: CatalogUse) => Found {
  const omit = new Set(site.omit);
  const undrawn = new Set(site.unsupported);
  const newer = (m: CatalogEntryMeta) => compareCatalogVersions(m.since, site.version) > 0;
  const known = (m: CatalogEntryMeta): Found => ({
    state: "known",
    stability: m.stability,
    ...(m.deprecated?.replacement ? { replacement: m.deprecated.replacement } : {}),
  });
  return (u) => {
    const primitive = u.kind === "component" ? own(meta.primitives, u.name) : undefined;
    if (primitive) {
      if (newer(primitive)) return { state: "unsupported", since: primitive.since };
      if (undrawn.has(u.name)) return { state: "unsupported" };
      return omit.has(u.name) ? { state: "unknown", omitted: true } : known(primitive);
    }
    const builtIn = own(meta.blocks, u.name);
    if (builtIn && newer(builtIn)) return { state: "unsupported", since: builtIn.since };
    const type = site.blocks.get(u.name);
    if (!type) return { state: "unknown" };
    return builtIn ? known(builtIn) : { state: "known", stability: type.stability ?? "stable" };
  };
}
