/**
 * A small semver check for `cloudhal doctor`'s `toolchain_skew` (RFC-0049 §6): versions, their
 * order, and the range syntax the toolchain's `peerDependencies` use — exact (`1.2.3`, `=1.2.3`,
 * `v1.2.3`), `x`/`*` wildcards and partials (`1.x`, `1.2`, `*`, empty), `^`, `~`, `>=`, `>`, `<=`,
 * `<`, comparators joined by spaces (and), and `||` (or). Anything else (hyphen ranges, `npm:` or
 * `workspace:` specs) is "cannot check", never a violation.
 *
 * Prereleases are ordered by semver precedence, without npm's rule that a range admits a
 * prerelease only on its own `major.minor.patch`: a prerelease install never makes a false error.
 * Inputs are length-checked and scanned with `indexOf`/`split`, no pattern over them (hard rule 13).
 */

export interface Version {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly pre: readonly string[];
}

/** Far above any real version or peer range; longer input is not parsed. */
const MAX_VERSION = 256;
const MAX_RANGE = 1024;

const isDigits = (s: string) => s.length > 0 && [...s].every((c) => c >= "0" && c <= "9");
const num = (s: string) => (isDigits(s) && s.length <= 15 ? Number(s) : undefined);

/** `1.2.3`, `v1.2.3`, `1.2.3-beta.1+build` → its parts; `undefined` when not a full version. */
export function parseVersion(text: string): Version | undefined {
  if (text.length > MAX_VERSION) return undefined;
  let v = text.trim();
  if (v.startsWith("v") || v.startsWith("=")) v = v.slice(1);
  const plus = v.indexOf("+");
  if (plus >= 0) v = v.slice(0, plus);
  const dash = v.indexOf("-");
  const core = dash >= 0 ? v.slice(0, dash) : v;
  const pre = dash >= 0 ? v.slice(dash + 1).split(".") : [];
  if (pre.some((p) => p === "")) return undefined;
  const parts = core.split(".");
  if (parts.length !== 3) return undefined;
  const [major, minor, patch] = parts.map(num);
  if (major === undefined || minor === undefined || patch === undefined) return undefined;
  return { major, minor, patch, pre };
}

function comparePre(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return b.length - a.length; // a release sorts after
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const [x, y] = [a[i], b[i]];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const [nx, ny] = [num(x), num(y)];
    if (nx !== undefined && ny !== undefined) return nx < ny ? -1 : 1;
    if (nx !== undefined) return -1; // numeric identifiers sort first
    if (ny !== undefined) return 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

/** Negative, zero or positive as `a` is older than, equal to or newer than `b`. */
export function compareVersions(a: Version, b: Version): number {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch || comparePre(a.pre, b.pre);
}

/** `compareVersions` over strings; `undefined` when either is not a full version. */
export function compareVersionText(a: string, b: string): number | undefined {
  const [x, y] = [parseVersion(a), parseVersion(b)];
  return x && y ? compareVersions(x, y) : undefined;
}

type Op = ">=" | ">" | "<=" | "<" | "=";
interface Comparator {
  readonly op: Op;
  readonly v: Version;
}

const at = (major: number, minor = 0, patch = 0): Version => ({ major, minor, patch, pre: [] });
const isWild = (s: string | undefined) => s === undefined || s === "x" || s === "X" || s === "*";

/** `1`, `1.2`, `1.x`, `1.2.3-beta`: the given numbers (wildcards as `undefined`) and the rest. */
function parsePartial(text: string): { nums: (number | undefined)[]; v?: Version } | undefined {
  const full = parseVersion(text);
  if (full) return { nums: [full.major, full.minor, full.patch], v: full };
  const parts = (text.startsWith("v") ? text.slice(1) : text).split(".");
  if (parts.length > 3) return undefined;
  const nums: (number | undefined)[] = [];
  let wild = false;
  for (const p of parts) {
    if (isWild(p)) wild = true;
    else if (wild) return undefined; // `1.x.3`
    const n = isWild(p) ? undefined : num(p);
    if (!isWild(p) && n === undefined) return undefined;
    nums.push(n);
  }
  while (nums.length < 3) nums.push(undefined);
  return { nums };
}

/** A partial version's numbers (wildcards as `undefined`), its lowest and its next version. */
interface Bounds {
  readonly M: number;
  readonly m: number | undefined;
  readonly p: number | undefined;
  readonly low: Version;
  /** The first version above what the partial names (`1.2` → 1.3.0, `1` → 2.0.0); none for a full one. */
  readonly next: Version | undefined;
}

/** `^`: below the next change of the left-most non-zero number (`^0.2.3` → <0.3.0). */
function caretUpper({ M, m, p }: Bounds): Version {
  if (M > 0 || m === undefined) return at(M + 1);
  return m > 0 || p === undefined ? at(0, m + 1) : at(0, 0, p + 1);
}

const range = (low: Version, upper: Version): Comparator[] => [
  { op: ">=", v: low },
  { op: "<", v: upper },
];

/** Each operator as comparators over a partial version; the empty operator is an exact match. */
const OPERATORS: Readonly<Record<string, (b: Bounds) => Comparator[]>> = {
  "^": (b) => range(b.low, caretUpper(b)),
  "~": (b) => range(b.low, b.m === undefined ? at(b.M + 1) : at(b.M, b.m + 1)),
  ">": (b) => [b.next ? { op: ">=", v: b.next } : { op: ">", v: b.low }],
  "<=": (b) => [b.next ? { op: "<", v: b.next } : { op: "<=", v: b.low }],
  ">=": (b) => [{ op: ">=", v: b.low }],
  "<": (b) => [{ op: "<", v: b.low }],
  "=": (b) => (b.next ? range(b.low, b.next) : [{ op: "=", v: b.low }]),
  "": (b) => (b.next ? range(b.low, b.next) : [{ op: "=", v: b.low }]),
};

/** The comparators of one token such as `^1.2.3`, `>=4`, `1.x` or `*`. */
function comparators(token: string): Comparator[] | undefined {
  const op = [">=", "<=", ">", "<", "^", "~", "="].find((o) => token.startsWith(o)) ?? "";
  const rest = token.slice(op.length);
  if (isWild(rest) || rest === "") return []; // any version
  const parsed = parsePartial(rest);
  if (!parsed) return undefined;
  const [M, m, p] = parsed.nums;
  if (M === undefined) return [];
  const low = parsed.v ?? at(M, m ?? 0, p ?? 0);
  const next = p !== undefined ? undefined : m !== undefined ? at(M, m + 1) : at(M + 1);
  return (OPERATORS[op] as (b: Bounds) => Comparator[])({ M, m, p, low, next });
}

const TEST: Readonly<Record<Op, (c: number) => boolean>> = {
  ">=": (c) => c >= 0,
  ">": (c) => c > 0,
  "<=": (c) => c <= 0,
  "<": (c) => c < 0,
  "=": (c) => c === 0,
};

/** The range as alternatives of comparator sets; `undefined` when it uses other syntax. */
export function parseRange(range: string): Comparator[][] | undefined {
  if (range.length > MAX_RANGE) return undefined;
  const out: Comparator[][] = [];
  for (const alt of range.split("||")) {
    // `>= 1.2.3` is one comparator: join an operator to the version after it
    const tokens: string[] = [];
    for (const t of alt.trim().split(" ")) {
      if (t === "") continue;
      const last = tokens[tokens.length - 1];
      if (last !== undefined && [">=", "<=", ">", "<", "=", "^", "~"].includes(last))
        tokens[tokens.length - 1] = `${last}${t}`;
      else tokens.push(t);
    }
    if (tokens.includes("-")) return undefined; // hyphen range: not used by peer ranges here
    const set: Comparator[] = [];
    for (const t of tokens) {
      const cs = comparators(t);
      if (!cs) return undefined;
      set.push(...cs);
    }
    out.push(set);
  }
  return out;
}

/** True when `version` is in `range`; `undefined` when either cannot be checked. */
export function satisfies(version: string, range: string): boolean | undefined {
  const v = parseVersion(version);
  const alts = parseRange(range);
  if (!v || !alts) return undefined;
  return alts.some((set) => set.every((c) => TEST[c.op](compareVersions(v, c.v))));
}
