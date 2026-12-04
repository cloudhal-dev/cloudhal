/**
 * RFC-0051 §1: what in a props schema narrows what stored values may be. Each finding is one
 * line naming the prop (`Button.variant: enum value "ghost" removed`). Wording (`title`,
 * `description`, `x-labels`) never reaches here: the golden file leaves it out. Widening (a
 * higher `maxLength`, a new enum value, a new optional prop, `integer` to `number`) passes.
 */

type Json = Readonly<Record<string, unknown>>;

const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number | undefined => (typeof v === "number" ? v : undefined);
const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
const show = (v: number | undefined) => (v === undefined ? "none" : String(v));

/** Two versions of one schema, where they sit (`Button.size`), and the findings so far. */
interface Pair {
  readonly old: Json;
  readonly next: Json;
  readonly at: string;
  readonly out: string[];
}

/** A bound that may only go down (`maxLength`, `maximum`, `maxItems`): added or lowered narrows. */
function upper(key: string, { old, next, at, out }: Pair): void {
  const [a, b] = [num(old[key]), num(next[key])];
  if (b !== undefined && (a === undefined || b < a))
    out.push(`${at}: ${key} lowered from ${show(a)} to ${b}`);
}

/** A bound that may only go up (`minLength`, `minimum`, `minItems`): added or raised narrows. */
function lower(key: string, { old, next, at, out }: Pair): void {
  const [a, b] = [num(old[key]), num(next[key])];
  if (b !== undefined && (a === undefined || b > a))
    out.push(`${at}: ${key} raised from ${show(a)} to ${b}`);
}

/** A string or number constraint that may only be dropped, never added or changed. */
function fixed(key: string, { old, next, at, out }: Pair): void {
  if (next[key] !== undefined && next[key] !== old[key])
    out.push(`${at}: ${key} ${old[key] === undefined ? "added" : "changed"}`);
}

function diffString(p: Pair): void {
  const { old, next, at, out } = p;
  if (Array.isArray(next.enum)) {
    if (!Array.isArray(old.enum)) out.push(`${at}: now limited to an enum`);
    else {
      const kept = new Set(strings(next.enum));
      const gone = strings(old.enum).filter((v) => !kept.has(v));
      if (gone.length)
        out.push(`${at}: enum value(s) ${gone.map((v) => `"${v}"`).join(", ")} removed`);
    }
  }
  upper("maxLength", p);
  lower("minLength", p);
  fixed("pattern", p);
  fixed("format", p);
}

function diffNumber(p: Pair): void {
  const { old, next, at, out } = p;
  upper("maximum", p);
  lower("minimum", p);
  const [a, b] = [num(old.multipleOf), num(next.multipleOf)];
  // Wider only when every old multiple is a new one: the old step is a multiple of the new.
  if (b !== undefined && (a === undefined || !Number.isInteger(Number((a / b).toFixed(9)))))
    out.push(`${at}: multipleOf ${a === undefined ? "added" : `changed from ${a} to ${b}`}`);
}

/** Every narrowing between two prop schemas of the subset, at `at`. */
export function diffSchema(old: unknown, next: unknown, at: string, out: string[]): void {
  if (!isObj(old) || !isObj(next)) return;
  if (old.type !== next.type) {
    if (!(old.type === "integer" && next.type === "number"))
      out.push(`${at}: type ${String(old.type)} changed to ${String(next.type)}`);
    return;
  }
  const p: Pair = { old, next, at, out };
  if (old.type === "string") diffString(p);
  else if (old.type === "number" || old.type === "integer") diffNumber(p);
  else if (old.type === "object") diffObject(old, next, at, out);
  else if (old.type === "array") {
    upper("maxItems", p);
    lower("minItems", p);
    diffSchema(old.items, next.items, `${at}[]`, out);
  }
}

/** Removed props, newly required props, and narrowings of the props both have. */
export function diffObject(old: Json, next: Json, at: string, out: string[]): void {
  const before = isObj(old.properties) ? old.properties : {};
  const after = isObj(next.properties) ? next.properties : {};
  for (const [name, s] of Object.entries(before)) {
    if (!Object.hasOwn(after, name)) out.push(`${at}.${name}: prop removed`);
    else diffSchema(s, after[name], `${at}.${name}`, out);
  }
  const required = new Set(strings(old.required));
  for (const name of strings(next.required))
    if (!required.has(name))
      out.push(
        `${at}.${name}: ${Object.hasOwn(before, name) ? "now required" : "new required prop"}`,
      );
  diffContrast(old["x-contrast"], next["x-contrast"], at, out);
}

/** RFC-0017 contrast rules: a new pair, or a higher ratio, refuses colours that passed. */
function diffContrast(old: unknown, next: unknown, at: string, out: string[]): void {
  const key = (r: unknown[]) => [String(r[0]), String(r[1])].sort().join("/");
  const before = new Map<string, number>();
  for (const r of Array.isArray(old) ? old : [])
    if (Array.isArray(r)) before.set(key(r), Number(r[2]));
  for (const r of Array.isArray(next) ? next : []) {
    if (!Array.isArray(r)) continue;
    const was = before.get(key(r));
    if (was === undefined || Number(r[2]) > was)
      out.push(`${at}: contrast rule ${key(r)} ${was === undefined ? "added" : "raised"}`);
  }
}

/** A child rule (`none`, `any` or a list) that allows fewer children than before. */
export function diffChildren(old: unknown, next: unknown, at: string, out: string[]): void {
  if (old === "none" || old === undefined) return;
  if (next === "any") return;
  if (old === "any" || next === "none") {
    out.push(`${at}: children narrowed from ${JSON.stringify(old)} to ${JSON.stringify(next)}`);
    return;
  }
  const kept = new Set(strings(next));
  const gone = strings(old).filter((c) => !kept.has(c));
  if (gone.length) out.push(`${at}: children no longer allow ${gone.join(", ")}`);
}
