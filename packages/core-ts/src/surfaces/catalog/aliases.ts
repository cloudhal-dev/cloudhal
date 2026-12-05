/**
 * RFC-0054 §6: write-time aliases and the names that only rank alternatives.
 *
 * - `ALIASES` maps the other names agents write (`Input`, `Separator`) to the primitive that declares
 *   them in `intent.aliases`. Repair rewrites them before a write (`nearestComponent`), with the
 *   props that move; they never reach the store, `migrateSurface` never applies them, and they are
 *   not in the compat gate.
 * - `SUGGESTED` maps each `intent.suggestFor` name (`Slideshow`) to the primitives that list it.
 *   Those are never repaired (a wrong guess would be silent); they put the primitives first in a
 *   refusal's alternatives.
 *
 * Keys are lowercase, so a lookup folds case. Pure, Worker-safe.
 */
import { SPECS } from "./specs/index.ts";

/** A prop an alias names differently: moved to `to`, when its value is one of `values` (if set). */
export interface AliasPropMove {
  readonly from: string;
  readonly to: string;
  readonly values?: readonly string[];
}

export interface AliasEntry {
  /** The alias as written in the spec. */
  readonly alias: string;
  /** The primitive it becomes. */
  readonly target: string;
  readonly moves: readonly AliasPropMove[];
}

/** The props each alias moves (RFC-0054 §6's table); an alias without an entry moves none. */
const MOVES: Readonly<Record<string, readonly AliasPropMove[]>> = {
  Input: [{ from: "type", to: "kind", values: ["text", "email"] }],
  Collapsible: [{ from: "title", to: "summary" }],
};

export const ALIASES: ReadonlyMap<string, AliasEntry> = new Map(
  SPECS.flatMap((s) =>
    (s.intent?.aliases ?? []).map(
      (alias) =>
        [alias.toLowerCase(), { alias, target: s.name, moves: MOVES[alias] ?? [] }] as const,
    ),
  ),
);

/** The alias entry for `name` (case ignored), if it is one. */
export const aliasOf = (name: string): AliasEntry | undefined => ALIASES.get(name.toLowerCase());

/** `suggestFor` name (lowercase) → the primitives that list it, in spec order. */
export const SUGGESTED: ReadonlyMap<string, readonly string[]> = (() => {
  const out = new Map<string, string[]>();
  for (const s of SPECS)
    for (const n of s.intent?.suggestFor ?? []) {
      const key = n.toLowerCase();
      out.set(key, [...(out.get(key) ?? []), s.name]);
    }
  return out;
})();

/** What a primitive is for, in a few words (its `intent.needs[0]`); undefined for other names. */
export function whyOf(name: string): string | undefined {
  return SPECS.find((s) => s.name === name)?.intent?.needs[0];
}

/**
 * Moves an alias's props to the target's names. Returns the props and one note per move; a value
 * outside `values` stays where it is (the unknown-prop repair then drops and reports it).
 */
export function moveAliasProps(
  entry: AliasEntry,
  props: Readonly<Record<string, unknown>>,
): { props: Record<string, unknown>; moved: string[] } {
  const out: Record<string, unknown> = { ...props };
  const moved: string[] = [];
  for (const m of entry.moves) {
    if (!Object.hasOwn(out, m.from) || Object.hasOwn(out, m.to)) continue;
    const v = out[m.from];
    if (m.values && !(typeof v === "string" && m.values.includes(v))) continue;
    out[m.to] = v;
    delete out[m.from];
    moved.push(`${m.from} → ${m.to}`);
  }
  return { props: out, moved };
}
