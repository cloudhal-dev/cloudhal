/**
 * RFC-0051 §2: one block name renamed in a markdown body (an entry's body, a page's `richText`
 * section, a `richText` field value). Two places hold a name there:
 *
 * - **directives**: the opening line of a leaf (`::name{…}`) or of a container that closes
 *   (`:::name{…}` … `:::`), as `directives.ts` reads them;
 * - **```surface fences** (RFC-0020 §5): a component line's `"component"`.
 *
 * One pass over the lines, with `indexOf`-style scanning only (AGENTS.md rule 13): no regex runs
 * over the body, and a container's close is found through a table of open fences, so a body of
 * many unclosed containers stays linear. Fenced code is skipped, as the directive parser and
 * `bodySurfaces` skip it. Whatever the pass cannot reach (a directive behind a quote or list
 * marker, which the markdown parser may still read) stays as written and is counted in
 * `leftovers`, so the CLI can name the node for a hand edit. Worker-safe.
 */
import { parseOpening } from "../directives.ts";
import { closesFence, fenceOpen } from "../surfaces/body.ts";

export interface MarkdownRename {
  /** The body with the name renamed (the same string when nothing changed). */
  readonly text: string;
  /** Directive opening lines renamed. */
  readonly directives: number;
  /** ```surface fence components renamed. */
  readonly components: number;
  /** Lines that may still use the old name, behind a quote or list marker (left as written). */
  readonly leftovers: number;
}

const NONE = (text: string): MarkdownRename => ({
  text,
  directives: 0,
  components: 0,
  leftovers: 0,
});

/** `n` when the line is exactly `n` colons (n ≥ 3) and then only spaces or tabs, else 0. */
function closingColons(line: string): number {
  let n = 0;
  while (line.charCodeAt(n) === 58) n++; // ":"
  if (n < 3) return 0;
  for (let i = n; i < line.length; i++) {
    const c = line[i];
    if (c !== " " && c !== "\t") return 0;
  }
  return n;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** A fence line with its `"component"` renamed (key order kept), or `undefined`. */
function renameComponentLine(line: string, from: string, to: string): string | undefined {
  if (!line.includes(from)) return undefined;
  const start = line.indexOf("{");
  if (start === -1 || line.slice(0, start).trim() !== "") return undefined;
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (!isObj(value) || value.component !== from) return undefined;
  const cr = line.endsWith("\r") ? "\r" : "";
  return `${line.slice(0, start)}${JSON.stringify({ ...value, component: to })}${cr}`;
}

interface Open {
  readonly fence: number;
  readonly line: number;
  readonly name: string;
}

/** Open containers, with the lowest stack index of each fence length (an O(1) close lookup). */
class Containers {
  readonly #stack: Open[] = [];
  readonly #first = new Map<number, number>();

  push(open: Open): void {
    if (!this.#first.has(open.fence)) this.#first.set(open.fence, this.#stack.length);
    this.#stack.push(open);
  }

  /**
   * A line of `fence` colons: the outermost open container of that length closes (as the
   * directive parser scans from the outside in); every container opened inside it stays unclosed
   * and is no directive. Returns the closed one.
   */
  close(fence: number): Open | undefined {
    const at = this.#first.get(fence);
    if (at === undefined) return undefined;
    const closed = this.#stack[at];
    while (this.#stack.length > at) {
      const top = this.#stack.pop() as Open;
      if (this.#first.get(top.fence) === this.#stack.length) this.#first.delete(top.fence);
    }
    return closed;
  }
}

const PREFIX = new Set([..." \t>-*+0123456789.)"]);

/**
 * Whether a line outside fenced code holds `from` behind a quote or list marker (`> ::from{…}`,
 * `1. ::from`, an indented list continuation): the markdown parser may still read it as a
 * directive (or, in a quoted fence, a component), but this pass leaves it alone. A count for the
 * report, not a parse; linear.
 */
function nestedUse(line: string, from: string): boolean {
  if (!line.includes(from)) return false;
  let i = 0;
  while (i < line.length && PREFIX.has(line[i] as string)) i++;
  if (i === 0) return false;
  const rest = line.slice(i);
  if (rest.startsWith("::")) return parseOpening(rest)?.name === from;
  return renameComponentLine(rest, from, from) !== undefined;
}

/** `from` renamed to `to` in a markdown body (both plain block names, checked by the caller). */
export function renameBlockInMarkdown(markdown: string, from: string, to: string): MarkdownRename {
  if (!markdown.includes(from)) return NONE(markdown);
  const lines = markdown.split("\n");
  const renamed = new Map<number, number>(); // line → colons before the name
  const open = new Containers();
  let code: { fence: string; surface: boolean } | undefined;
  let components = 0;
  let leftovers = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    const bare = line.endsWith("\r") ? line.slice(0, -1) : line;
    if (code) {
      if (closesFence(bare, code.fence)) code = undefined;
      else if (code.surface) {
        const next = renameComponentLine(line, from, to);
        if (next !== undefined) {
          lines[i] = next;
          components++;
        }
      }
      continue;
    }
    const fence = fenceOpen(bare);
    if (fence) {
      code = { fence: fence[0], surface: fence[1] === "surface" };
      continue;
    }
    if (!line.startsWith("::")) {
      if (nestedUse(line, from)) leftovers++;
      continue;
    }
    const colons = closingColons(line);
    if (colons) {
      const closed = open.close(colons);
      if (closed?.name === from) renamed.set(closed.line, closed.fence);
      continue;
    }
    const d = parseOpening(line);
    if (!d) continue;
    if (d.fence > 2) open.push({ fence: d.fence, line: i, name: d.name });
    else if (d.name === from) renamed.set(i, 2);
  }
  for (const [i, at] of renamed) {
    const line = lines[i] as string;
    lines[i] = `${line.slice(0, at)}${to}${line.slice(at + from.length)}`;
  }
  if (renamed.size === 0 && components === 0) return { ...NONE(markdown), leftovers };
  return { text: lines.join("\n"), directives: renamed.size, components, leftovers };
}
