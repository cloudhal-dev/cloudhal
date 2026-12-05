/**
 * RFC-0052 §4: the compat gate's `markup` and `runtime` sections. `markupGolden` takes each
 * primitive's parts from its spec (markup 1, and markup 2 for the primitives whose
 * `markupParts[2]` differs); `runtimeGolden` takes the served module names from
 * `runtime-modules.ts`. `diffMarkup` and `diffRuntime` list what a theme's CSS or an old cached page
 * could lose.
 *
 * Breaking, for stable primitives: a removed markup version; within a version, a removed part, a
 * changed slot, tag or role, a removed state, native state, CSS variable, orientation or legacy
 * class, or a legacy class moved to another part. For modules: a removed module, served path
 * (current or alias) or bound slot. Additions are minor; an experimental primitive may change in a
 * minor (RFC-0051). Pure; read only by `compat.ts` and `scripts/catalog-compat.ts`.
 */

import { RUNTIME_MODULES, type RuntimeModuleEntry } from "./runtime-modules.ts";
import type { MarkupVersion, PartSpec, PrimitiveSpec } from "./spec.ts";
import { SPECS } from "./specs/index.ts";

/** One part as the golden file pins it: the spec's part without `attrs`, lists sorted. */
export interface GoldenPart {
  readonly slot: string;
  readonly tag: string;
  readonly role?: string;
  readonly legacyClass?: string;
  readonly states?: readonly string[];
  readonly native?: readonly string[];
  readonly cssVars?: readonly string[];
  readonly orientation?: true;
}

export interface GoldenPrimitiveMarkup {
  readonly parts: Readonly<Record<string, GoldenPart>>;
}

/** `versions`, then one map per version (`"1"`, `"2"`): primitive name → its parts. */
export type GoldenMarkup = { readonly versions: readonly number[] } & {
  readonly [version: string]: unknown;
};

export type GoldenRuntime = Readonly<Record<string, RuntimeModuleEntry>>;

const byKey = <T>(entries: [string, T][]): Record<string, T> =>
  Object.fromEntries(entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

const sorted = (v: readonly string[] | undefined) => (v?.length ? [...v].sort() : undefined);

function goldenPart(spec: PrimitiveSpec, name: string, p: PartSpec<unknown>): GoldenPart {
  const lists = { states: sorted(p.states), native: sorted(p.native), cssVars: sorted(p.cssVars) };
  return {
    slot: name === "root" ? spec.slot : `${spec.slot}-${name}`,
    tag: p.tag,
    ...(p.role !== undefined ? { role: p.role } : {}),
    ...(p.legacyClass !== undefined ? { legacyClass: p.legacyClass } : {}),
    ...Object.fromEntries(Object.entries(lists).filter(([, v]) => v !== undefined)),
    ...(p.orientation ? { orientation: true as const } : {}),
  };
}

/** A primitive's parts in markup `v`: v1's, with `markupParts[2]` replacing (`null` dropping) them. */
function partsIn(spec: PrimitiveSpec, v: MarkupVersion): Record<string, GoldenPart> {
  const parts: Record<string, PartSpec<unknown> | null> = { ...spec.parts };
  if (v === 2) Object.assign(parts, spec.markupParts?.[2]);
  return byKey(
    Object.entries(parts).flatMap(([name, p]): [string, GoldenPart][] =>
      p ? [[name, goldenPart(spec, name, p)]] : [],
    ),
  );
}

/** Markup 1 for every primitive; markup 2 only for the primitives that differ in it. */
export function markupGolden(specs: readonly PrimitiveSpec[] = SPECS): GoldenMarkup {
  const v2 = specs.filter((s) => s.markupParts?.[2] !== undefined);
  const table = (list: readonly PrimitiveSpec[], v: MarkupVersion) =>
    byKey(list.map((s): [string, GoldenPrimitiveMarkup] => [s.name, { parts: partsIn(s, v) }]));
  return {
    versions: v2.length ? [1, 2] : [1],
    "1": table(specs, 1),
    ...(v2.length ? { "2": table(v2, 2) } : {}),
  };
}

export function runtimeGolden(modules: GoldenRuntime = RUNTIME_MODULES): GoldenRuntime {
  return byKey(
    Object.entries(modules).map(([name, m]): [string, RuntimeModuleEntry] => [
      name,
      { path: m.path, aliases: [...m.aliases], ...(m.binds ? { binds: [...m.binds].sort() } : {}) },
    ]),
  );
}

type Table = Readonly<Record<string, GoldenPrimitiveMarkup>>;
const own = <T>(r: Readonly<Record<string, T>> | undefined, k: string): T | undefined =>
  r && Object.hasOwn(r, k) ? r[k] : undefined;
const classes = (p: GoldenPart | undefined) => (p?.legacyClass ?? "").split(" ").filter(Boolean);
const missing = (was: readonly string[] | undefined, now: readonly string[] | undefined) =>
  (was ?? []).filter((x) => !(now ?? []).includes(x));

/** One part's narrowing between two versions of the golden file. */
function diffPart(at: string, was: GoldenPart, now: GoldenPart, out: string[]): void {
  for (const key of ["slot", "tag", "role"] as const)
    if (was[key] !== now[key])
      out.push(`${at}: ${key} changed from ${was[key] ?? "none"} to ${now[key] ?? "none"}`);
  for (const key of ["states", "native", "cssVars"] as const) {
    const gone = missing(was[key], now[key]);
    if (gone.length) out.push(`${at}: ${key} ${gone.join(", ")} removed`);
  }
  if (was.orientation && !now.orientation) out.push(`${at}: data-orientation removed`);
}

/** Legacy classes of one primitive: each stays on the part it was on. */
function diffClasses(at: string, was: Table[string], now: Table[string], out: string[]): void {
  for (const [part, p] of Object.entries(was.parts)) {
    if (!own(now.parts, part)) continue; // the part's removal is reported
    for (const c of classes(p)) {
      if (classes(own(now.parts, part)).includes(c)) continue;
      const to = Object.keys(now.parts).find((q) => classes(own(now.parts, q)).includes(c));
      out.push(
        to
          ? `${at}.${part}: legacy class ${c} moved to part ${to}`
          : `${at}.${part}: legacy class ${c} removed`,
      );
    }
  }
}

/**
 * Breaking markup changes from `old` to `next`. `stability` reads the golden file's primitives:
 * an experimental one may change.
 */
export function diffMarkup(
  old: GoldenMarkup | undefined,
  next: GoldenMarkup,
  stability: (name: string) => string | undefined,
  out: string[],
): void {
  if (!old) return; // a golden file from before RFC-0052 P2: everything is new
  for (const v of old.versions) {
    const was = old[String(v)] as Table | undefined;
    const now = next[String(v)] as Table | undefined;
    if (!next.versions.includes(v) || !now) {
      out.push(`markup ${v}: version removed`);
      continue;
    }
    for (const [name, prim] of Object.entries(was ?? {})) {
      if (stability(name) === "experimental") continue; // may change in a minor
      const at = `markup ${v} ${name}`;
      const cur = own(now, name);
      if (!cur) {
        out.push(`${at}: no longer has markup ${v}`);
        continue;
      }
      for (const [part, p] of Object.entries(prim.parts)) {
        const q = own(cur.parts, part);
        if (!q) out.push(`${at}.${part}: part removed`);
        else diffPart(`${at}.${part}`, p, q, out);
      }
      diffClasses(at, prim, cur, out);
    }
  }
}

/** Breaking runtime changes: every module, served name and bound slot stays. */
export function diffRuntime(
  old: GoldenRuntime | undefined,
  next: GoldenRuntime,
  out: string[],
): void {
  for (const [name, was] of Object.entries(old ?? {})) {
    const now = own(next, name);
    if (!now) {
      out.push(`runtime ${name}: module removed (old pages still load ${was.path})`);
      continue;
    }
    const gone = missing([was.path, ...was.aliases], [now.path, ...now.aliases]);
    if (gone.length) out.push(`runtime ${name}: served path(s) ${gone.join(", ")} removed`);
    const unbound = missing(was.binds, now.binds);
    if (unbound.length) out.push(`runtime ${name}: no longer binds ${unbound.join(", ")}`);
  }
}
