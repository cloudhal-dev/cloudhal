/**
 * A small CSS reader for `platform.css` (RFC-0050 §4): statements and blocks with their source
 * offsets, enough to cut Tailwind's output into its parts and to list a stylesheet's selectors and
 * properties. One pass with `indexOf` scanners, no regular expressions (AGENTS.md hard rule 13):
 * comments, strings and parentheses are skipped, so a `{` or `;` inside them never counts.
 */

export interface CssNode {
  /** `at`: an at-rule (block or statement); `rule`: a style rule; `decl`: a declaration. */
  readonly kind: "at" | "rule" | "decl";
  /** The text before `{` or `;`, comments removed and whitespace collapsed. */
  readonly prelude: string;
  /** Source offsets of the whole node, from its prelude to its `}` or `;` (exclusive end). */
  readonly start: number;
  readonly end: number;
  /** Present on blocks. */
  readonly children?: readonly CssNode[];
}

interface Cursor {
  readonly css: string;
  i: number;
}

/** The offset just past a comment or string starting at `i`, or `i` when there is none. */
function skipOpaque(css: string, i: number): number {
  const c = css[i];
  if (c === "/" && css[i + 1] === "*") {
    const close = css.indexOf("*/", i + 2);
    return close < 0 ? css.length : close + 2;
  }
  if (c === '"' || c === "'") {
    let j = i + 1;
    while (j < css.length && css[j] !== c) j += css[j] === "\\" ? 2 : 1;
    return Math.min(j + 1, css.length);
  }
  return i;
}

/** Collapses whitespace runs to one space and trims, without a regular expression. */
export function collapse(text: string): string {
  let out = "";
  let space = false;
  for (const ch of text) {
    const ws = ch === " " || ch === "\n" || ch === "\t" || ch === "\r" || ch === "\f";
    if (ws) space = out.length > 0;
    else {
      if (space) out += " ";
      out += ch;
      space = false;
    }
  }
  return out;
}

/** The statement being read: where it starts (-1 before its first character) and its text. */
interface Pending {
  start: number;
  prelude: string;
  parens: number;
}

/** Takes a comment (dropped) or a string (kept in the prelude); false when there is none. */
function takeOpaque(cur: Cursor, p: Pending): boolean {
  const skipped = skipOpaque(cur.css, cur.i);
  if (skipped === cur.i) return false;
  if (cur.css[cur.i] !== "/") {
    if (p.start < 0) p.start = cur.i;
    p.prelude += cur.css.slice(cur.i, skipped);
  }
  cur.i = skipped;
  return true;
}

/** Ends the pending statement at `c` (`;` or `{`, the block read through its `}`). */
function endStatement(cur: Cursor, p: Pending, nodes: CssNode[]): void {
  const from = p.start < 0 ? cur.i : p.start;
  const c = cur.css[cur.i++];
  if (c === ";") nodes.push(leaf(p.prelude, from, cur.i));
  else {
    const children = parseList(cur, true);
    cur.i++; // the closing brace
    const text = collapse(p.prelude);
    const kind = text.startsWith("@") ? "at" : "rule";
    nodes.push({ kind, prelude: text, start: from, end: cur.i, children });
  }
  p.start = -1;
  p.prelude = "";
}

/**
 * Reads one character into the pending statement, or returns it when it ends one: `{`, `;` or
 * `}` outside parentheses.
 */
function readChar(cur: Cursor, p: Pending): "{" | ";" | "}" | undefined {
  const c = cur.css[cur.i] as string;
  if (c === "(") p.parens++;
  else if (c === ")") p.parens = Math.max(0, p.parens - 1);
  if (p.parens === 0 && (c === "{" || c === ";" || c === "}")) return c;
  if (p.start < 0 && !isSpace(c)) p.start = cur.i;
  if (p.start >= 0) p.prelude += c;
  cur.i++;
  return undefined;
}

function parseList(cur: Cursor, nested: boolean): CssNode[] {
  const nodes: CssNode[] = [];
  const p: Pending = { start: -1, prelude: "", parens: 0 };
  while (cur.i < cur.css.length) {
    if (takeOpaque(cur, p)) continue;
    const end = readChar(cur, p);
    if (end === "{" || end === ";") endStatement(cur, p, nodes);
    else if (end === "}") {
      // a block's last declaration needs no `;`
      if (p.start >= 0) nodes.push(leaf(p.prelude, p.start, cur.i));
      if (nested) return nodes;
      cur.i++; // a stray `}` at the top level
      p.start = -1;
      p.prelude = "";
    }
  }
  if (p.start >= 0) nodes.push(leaf(p.prelude, p.start, cur.css.length));
  return nodes;
}

const isSpace = (c: string) => c === " " || c === "\n" || c === "\t" || c === "\r" || c === "\f";

function leaf(prelude: string, start: number, end: number): CssNode {
  const text = collapse(prelude);
  return { kind: text.startsWith("@") ? "at" : "decl", prelude: text, start, end };
}

/** Parses a stylesheet into its top-level nodes. */
export function parseCss(css: string): CssNode[] {
  return parseList({ css, i: 0 }, false);
}

/** The property name of a declaration (`color: red` → `color`). */
export function propertyOf(decl: CssNode): string {
  const colon = decl.prelude.indexOf(":");
  return (colon < 0 ? decl.prelude : decl.prelude.slice(0, colon)).trim();
}

/** Splits a selector list at its top-level commas (`:is(a, b), c` → `:is(a, b)`, `c`). */
export function splitSelectors(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < list.length; i++) {
    const skipped = skipOpaque(list, i);
    if (skipped !== i) {
      i = skipped - 1;
      continue;
    }
    const c = list[i];
    if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth = Math.max(0, depth - 1);
    else if (c === "," && depth === 0) {
      out.push(list.slice(from, i).trim());
      from = i + 1;
    }
  }
  out.push(list.slice(from).trim());
  return out.filter((s) => s.length > 0);
}

function importantCuts(css: string, nodes: readonly CssNode[], cuts: [number, number][]): void {
  for (const node of nodes) {
    if (node.children) importantCuts(css, node.children, cuts);
    else if (node.kind === "decl" && node.prelude.endsWith("!important")) {
      const bang = css.lastIndexOf("!important", node.end);
      let from = bang;
      while (from > node.start && isSpace(css[from - 1] as string)) from--;
      cuts.push([from, bang + "!important".length]);
    }
  }
}

/**
 * Drops `!important` from every declaration. In a cascade layer it would invert: a layered
 * important declaration beats every unlayered one, important or not (RFC-0050 invariant 2).
 */
export function dropImportant(css: string): { css: string; dropped: number } {
  const cuts: [number, number][] = [];
  importantCuts(css, parseCss(css), cuts);
  cuts.sort((a, b) => a[0] - b[0]);
  let out = "";
  let last = 0;
  for (const [from, to] of cuts) {
    out += css.slice(last, from);
    last = to;
  }
  return { css: out + css.slice(last), dropped: cuts.length };
}
