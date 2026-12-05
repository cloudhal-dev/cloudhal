/**
 * Build chat's lines (RFC-0020 §6): the reader that cuts the model's stream into JSON objects,
 * the lenient parser that turns each into a step, and the addressing that gives a step's new
 * components paths and ids. Moved out of `build-turn.ts` (RFC-0054 P4c); pure, Worker-safe.
 */
import type { Page } from "@cloudhal/core-contracts";
import type { PatchOp } from "@cloudhal/core-ts/surfaces";

/** Names one docs line may ask for (RFC-0054 §3). */
export const DOCS_NAMES = 8;

/** Component names a partial line mentions so far (the ghost of the step being written). */
export function componentsIn(partial: string): string[] {
  return [...partial.matchAll(/"component"\s*:\s*"([A-Za-z][A-Za-z0-9-]{0,40})"/g)].map(
    (m) => m[1] as string,
  );
}

type Line =
  | { say: string }
  /** `repaired`: what Cloudhal fixed to read the line (reported with the step's repairs). */
  | { ops: PatchOp[]; repaired?: string }
  | { done: true }
  /** RFC-0054 §3: the docs the model asks for before its first ops line (≤ 8 names). */
  | { docs: string[] }
  | { invalid: string };

/**
 * A model's answer split into JSON objects as they complete, wherever its line breaks fall: an
 * object may be pretty-printed over several lines, several may share a line, and code fences or
 * prose between them are set aside instead of being refused one line at a time.
 */
export class JsonObjectReader {
  /** The closers the open brackets need; an object ends when the last one closes (any closer). */
  #open: string[] = [];
  #inString = false;
  #escape = false;
  #current = "";
  #outside = "";

  /** Feeds text; returns the objects (as text) and the prose lines it completed. */
  push(text: string): Array<{ object: string } | { prose: string }> {
    const out: Array<{ object: string } | { prose: string }> = [];
    for (const ch of text) {
      if (this.#open.length === 0) {
        if (ch === "{") {
          this.#flushOutside(out);
          this.#open = ["}"];
          this.#current = "{";
        } else if (ch === "\n") this.#flushOutside(out);
        else this.#outside += ch;
        continue;
      }
      this.#current += ch;
      if (this.#inString) {
        if (this.#escape) this.#escape = false;
        else if (ch === "\\") this.#escape = true;
        else if (ch === '"') this.#inString = false;
      } else if (ch === '"') this.#inString = true;
      else if (ch === "{") this.#open.push("}");
      else if (ch === "[") this.#open.push("]");
      // A wrong closer still closes (`parseLine` puts the brackets in order), so one slip at the
      // end of a long step does not swallow the lines after it.
      else if ((ch === "}" || ch === "]") && this.#open.pop() && this.#open.length === 0) {
        out.push({ object: this.#current });
        this.#current = "";
      }
    }
    return out;
  }

  /** The object being written now (for ghosts). */
  get partial(): string {
    return this.#current;
  }

  /** The end of the answer: an unclosed object is returned as it is (it will not parse). */
  end(): Array<{ object: string } | { prose: string }> {
    const out: Array<{ object: string } | { prose: string }> = [];
    this.#flushOutside(out);
    if (this.#current.trim()) out.push({ object: this.#current });
    this.#current = "";
    this.#open = [];
    this.#inString = false;
    return out;
  }

  #flushOutside(out: Array<{ object: string } | { prose: string }>): void {
    const text = this.#outside.trim();
    this.#outside = "";
    if (text && !text.startsWith("```")) out.push({ prose: text.slice(0, 200) });
  }
}

/** JSON with raw control characters in strings escaped and trailing commas dropped. */
export function lenientJson(text: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      else if (ch === "\n") {
        out += "\\n";
        continue;
      } else if (ch === "\r") continue;
      else if (ch === "\t") {
        out += "\\t";
        continue;
      }
      out += ch;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === ",") {
      const next = text.slice(i + 1).match(/^\s*([}\]])/);
      if (next) continue;
    }
    out += ch;
  }
  return out;
}

/**
 * Operations that address a surface component by its id (`/sections/2/components/cta/…`) are
 * rewritten to its position, as the page has it now; each rewrite is reported.
 */
/**
 * The op that makes a page's first heading (in reading order of its first surface with one) level
 * 1, or undefined when the page already has a level-1 heading (a Heading or a hero section) or no
 * heading at all.
 */
export function promoteFirstHeading(page: Page): PatchOp[] | undefined {
  const sections = page.sections ?? [];
  if (sections.some((s) => s.kind === "hero")) return undefined;
  const surfaces = sections.flatMap((s, i) => (s.kind === "surface" ? [{ s, i }] : []));
  if (
    surfaces.some(({ s }) =>
      s.components.some(
        (c) =>
          c.component === "Heading" && (c.props as { level?: unknown } | undefined)?.level === 1,
      ),
    )
  )
    return undefined;
  for (const { s, i } of surfaces) {
    const byId = new Map(s.components.map((c, j) => [c.id, { c, j }]));
    const seen = new Set<string>();
    const visit = (id: string): number | undefined => {
      if (seen.has(id)) return undefined;
      seen.add(id);
      const node = byId.get(id);
      if (!node) return undefined;
      if (node.c.component === "Heading") return node.j;
      for (const k of node.c.children ?? []) {
        const found = typeof k === "string" ? visit(k) : undefined;
        if (found !== undefined) return found;
      }
      return undefined;
    };
    const j = visit("root");
    if (j !== undefined)
      return [{ op: "add", path: `/sections/${i}/components/${j}/props/level`, value: 1 }];
  }
  return undefined;
}

export function componentPaths(
  page: Page,
  ops: readonly PatchOp[],
  catalogId = "blog@1",
): { ops: PatchOp[]; notes: string[] } {
  const notes: string[] = [];
  // Component ids per section as the ops go: what the page has, plus what earlier ops of the same
  // step (or held steps) add, so a step may add a component and then fill its children by id.
  const ids: (string[] | undefined)[] = page.sections.map((sec) =>
    sec.kind === "surface" ? sec.components.map((c) => c.id) : undefined,
  );
  // A new section's top container the model named something else (`hero-root`) became `root`:
  // later paths that use the old name follow it.
  const renamed = new Map<number, string>();
  const fix = (path: string): string =>
    path.replace(
      /^\/sections\/(\d+)\/components\/([a-z][a-z0-9-]{0,40})(?=\/|$)/,
      (m, i: string, name: string) => {
        const id = renamed.get(Number(i)) === name ? "root" : name;
        const j = ids[Number(i)]?.indexOf(id) ?? -1;
        if (j < 0) return m;
        notes.push(`${m} → /sections/${i}/components/${j}`);
        return `/sections/${i}/components/${j}`;
      },
    );
  const idOf = (v: unknown) =>
    v && typeof v === "object" && typeof (v as { id?: unknown }).id === "string"
      ? (v as { id: string }).id
      : undefined;
  const out: PatchOp[] = [];
  for (const o of ops) {
    // Components added to the section after the last one, which nobody added: the model meant a
    // new surface section; it is created first (its first container becomes its root).
    const target =
      typeof o.path === "string" ? /^\/sections\/(\d+)\/components\/(?:-|0)$/.exec(o.path) : null;
    if (o.op === "add" && target && Number(target[1]) === ids.length) {
      const first = (o as { value?: unknown }).value as
        | { id?: unknown; children?: unknown }
        | undefined;
      const container =
        Array.isArray(first?.children) &&
        first.children.length > 0 &&
        typeof first?.id === "string";
      const section = {
        id: `sec_${randomId()}`,
        kind: "surface",
        catalog: catalogId,
        components: [] as unknown[],
      };
      if (container && first?.id !== "root") renamed.set(ids.length, first?.id as string);
      out.push({ op: "add", path: "/sections/-", value: section } as PatchOp);
      notes.push(
        `section ${ids.length} did not exist: a new surface section holds what was added to it`,
      );
      ids.push([]);
      if (container && first?.id !== "root") {
        out.push({ ...o, value: { ...first, id: "root" } } as PatchOp);
        ids[ids.length - 1]?.push("root");
        notes.push(
          `section ${ids.length - 1}: its top component "${String(first?.id)}" is now "root"`,
        );
        continue;
      }
    }
    const next = {
      ...o,
      ...(typeof o.path === "string" ? { path: fix(o.path) } : {}),
      ...(typeof o.from === "string" ? { from: fix(o.from) } : {}),
    };
    if (next.op === "add" && typeof next.path === "string") {
      const v = (next as { value?: unknown }).value;
      if (next.path === "/sections/-" && v && typeof v === "object") {
        const named = rootNamed(v);
        if (named) {
          renamed.set(ids.length, named.from);
          (next as { value?: unknown }).value = named.value;
          notes.push(`section ${ids.length}: its top component "${named.from}" is now "root"`);
        }
        const comps = ((next as { value?: unknown }).value as { components?: unknown }).components;
        ids.push(Array.isArray(comps) ? comps.map(idOf).filter((x): x is string => !!x) : []);
      }
      const m = /^\/sections\/(\d+)\/components\/(-|\d+)$/.exec(next.path);
      const list = m ? ids[Number(m[1])] : undefined;
      const id = idOf(v);
      if (list && id) {
        if (m?.[2] === "-") list.push(id);
        else list.splice(Number(m?.[2]), 0, id);
      }
    }
    out.push(next);
  }
  return { ops: out, notes };
}

/** 12 letters and digits for a new section's id (`sec_…`). */
function randomId(): string {
  const abc = "ABCDEFGHJKMNPQRSTVWXYZ0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => abc[b % abc.length]).join("");
}

/**
 * A new surface section without a `root`: when exactly one of its components is nobody's child and
 * holds children of its own, it is the root the model meant (`hero-root`, `page`): renamed.
 */
function rootNamed(v: object): { from: string; value: unknown } | undefined {
  const comps = (v as { components?: unknown }).components;
  if (!Array.isArray(comps) || comps.length === 0) return undefined;
  const list = comps as { id?: unknown; children?: unknown }[];
  if (list.some((c) => c?.id === "root")) return undefined;
  const children = new Set(
    list
      .flatMap((c) => (Array.isArray(c?.children) ? c.children : []))
      .filter((k) => typeof k === "string"),
  );
  const tops = list.filter(
    (c) =>
      typeof c?.id === "string" &&
      !children.has(c.id) &&
      Array.isArray(c.children) &&
      c.children.length > 0,
  );
  const top = tops.length === 1 ? tops[0] : undefined;
  if (!top || typeof top.id !== "string") return undefined;
  const from = top.id;
  return {
    from,
    value: { ...v, components: list.map((c) => (c === top ? { ...c, id: "root" } : c)) },
  };
}

/**
 * Closing brackets matched to what is open (outside strings): a wrong closer becomes the right
 * one, a stray one is dropped and missing ones are added at the end. Models writing a long step
 * often slip on the last few (`}}}]]` for `}}]}`). Undefined when nothing needed changing.
 */
export function closeBrackets(text: string): string | undefined {
  const open: string[] = [];
  let out = "";
  let changed = false;
  let inString = false;
  let escaped = false;
  for (const ch of text) {
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      out += ch;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{" || ch === "[") open.push(ch === "{" ? "}" : "]");
    else if (ch === "}" || ch === "]") {
      const want = open.pop();
      if (want === undefined) {
        changed = true;
        continue;
      }
      if (want !== ch) changed = true;
      out += want;
      continue;
    }
    out += ch;
  }
  if (inString) return undefined;
  if (open.length) {
    changed = true;
    out += open.reverse().join("");
  }
  return changed ? out : undefined;
}

/** Where JSON.parse gave up, with a little of the text there, for the model to find its slip. */
function parseFailure(text: string): string {
  try {
    JSON.parse(text);
    return "";
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const at = /position (\d+)/.exec(message);
    const reason = message.replace(/ in JSON at position.*$/, "").replace(/^.*?: /, "");
    if (!at) return reason;
    const i = Number(at[1]);
    return `${reason} at character ${i}, near ${JSON.stringify(text.slice(Math.max(0, i - 40), i + 10))}`;
  }
}

export function parseLine(line: string): Line | undefined {
  const text = line.trim();
  if (!text || text.startsWith("```")) return undefined;
  let value: unknown;
  let repaired: string | undefined;
  try {
    value = JSON.parse(text);
  } catch {
    // Two common slips: raw line breaks or tabs inside strings, and trailing commas.
    const lenient = lenientJson(text);
    try {
      value = JSON.parse(lenient);
    } catch {
      // A third: closing brackets in the wrong order at the end of a long step.
      const closed = closeBrackets(lenient);
      try {
        if (closed === undefined) throw new Error("no change");
        value = JSON.parse(closed);
        repaired = "closing brackets put in order";
      } catch {
        return {
          invalid: `not one JSON object (${parseFailure(lenient)}); nothing in it was applied. Send it again in smaller steps: a new surface with its root and at most five components, then more steps that add the rest`,
        };
      }
    }
  }
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return { invalid: "each line must be one JSON object" };
  const v = value as Record<string, unknown>;
  if (typeof v.say === "string") return { say: v.say.slice(0, 500) };
  if (Array.isArray(v.ops)) return { ops: v.ops as PatchOp[], ...(repaired ? { repaired } : {}) };
  // Common slips, read as meant: one operation instead of a list, or a bare operation.
  if (v.ops && typeof v.ops === "object") return { ops: [v.ops as PatchOp] };
  if (typeof v.op === "string" && typeof v.path === "string")
    return { ops: [v as unknown as PatchOp] };
  if (Array.isArray(v.docs))
    return {
      docs: v.docs
        .filter((d): d is string => typeof d === "string")
        .slice(0, DOCS_NAMES)
        .map((d) => d.slice(0, 80)),
    };
  if (v.done === true) return { done: true };
  return { invalid: 'a line has "say", "ops" or "done"' };
}
