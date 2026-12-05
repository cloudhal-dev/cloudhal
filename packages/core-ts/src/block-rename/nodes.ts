/**
 * RFC-0051 §2: every place a node stores a block name, renamed in memory (the writer saves it).
 *
 * - Pages: `component` sections (`type`), `surface` sections (each component's `component`),
 *   `richText` sections in markdown (`markdown.ts`).
 * - Entries: a markdown `body`, and markdown inside `fields` values (`richText` fields and their
 *   repeater items).
 * - The site: the footer region (`chrome.footer.region`, a section, a surface in practice;
 *   RFC-0025 §2).
 * - Inside any of those, markdown held in string props and surface data (a callout's content, an
 *   FAQ answer, a `Markdown` primitive): its directives and fences render as blocks too.
 *
 * Markdown is only touched where `renameBlockInMarkdown` finds a directive or a fence component,
 * so plain text that merely mentions the name stays as written. Pure; Worker-safe.
 */
import type { ContentEntry, Page, Section, Site, SurfaceSection } from "@cloudhal/core-contracts";
import { renameBlockInMarkdown } from "./markdown.ts";

/** What a rename changed, summed over nodes. */
export interface BlockRenameCounts {
  /** `component` sections. */
  sections: number;
  /** Components of page surfaces and the footer region. */
  surfaceComponents: number;
  /** Directive opening lines in bodies, sections, fields and props. */
  directives: number;
  /** Components of ```surface fences in markdown. */
  fenceComponents: number;
}

export const noCounts = (): BlockRenameCounts => ({
  sections: 0,
  surfaceComponents: 0,
  directives: 0,
  fenceComponents: 0,
});

export function addCounts(into: BlockRenameCounts, more: BlockRenameCounts): void {
  into.sections += more.sections;
  into.surfaceComponents += more.surfaceComponents;
  into.directives += more.directives;
  into.fenceComponents += more.fenceComponents;
}

/** One node's rename: what it changed, and uses the rename could not reach. */
export interface NodeRename<T> {
  readonly next: T;
  readonly counts: BlockRenameCounts;
  readonly leftovers: number;
}

/** The running state of one node's rename. */
class Renamer {
  readonly counts = noCounts();
  leftovers = 0;
  changed = false;
  readonly from: string;
  readonly to: string;
  constructor(from: string, to: string) {
    this.from = from;
    this.to = to;
  }

  markdown(text: string): string {
    const r = renameBlockInMarkdown(text, this.from, this.to);
    this.counts.directives += r.directives;
    this.counts.fenceComponents += r.components;
    this.leftovers += r.leftovers;
    if (r.text !== text) this.changed = true;
    return r.text;
  }

  /** Markdown inside a JSON value's strings (props, data, field values); depth-capped. */
  json(value: unknown, depth = 0): unknown {
    if (typeof value === "string") return value.includes(this.from) ? this.markdown(value) : value;
    if (depth > 8 || typeof value !== "object" || value === null) return value;
    if (Array.isArray(value)) {
      const out = value.map((v) => this.json(v, depth + 1));
      return out.some((v, i) => v !== value[i]) ? out : value;
    }
    let changed = false;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = this.json(v, depth + 1);
      if (out[k] !== v) changed = true;
    }
    return changed ? out : value;
  }

  surface(section: SurfaceSection): SurfaceSection {
    const components = section.components.map((c) => {
      const props = c.props === undefined ? undefined : this.json(c.props);
      const renamed = c.component === this.from;
      if (renamed) {
        this.counts.surfaceComponents++;
        this.changed = true;
      }
      if (!renamed && props === c.props) return c;
      return {
        ...c,
        ...(renamed ? { component: this.to } : {}),
        ...(props !== undefined ? { props: props as typeof c.props } : {}),
      };
    });
    const data = section.data === undefined ? undefined : this.json(section.data);
    return {
      ...section,
      components: components as SurfaceSection["components"],
      ...(data !== undefined ? { data: data as typeof section.data } : {}),
    };
  }

  section(s: Section): Section {
    switch (s.kind) {
      case "component": {
        const props = this.json(s.props) as typeof s.props;
        if (s.type !== this.from) return props === s.props ? s : { ...s, props };
        this.counts.sections++;
        this.changed = true;
        return { ...s, type: this.to, props };
      }
      case "surface":
        return this.surface(s);
      case "richText":
        return s.format === "markdown" ? { ...s, body: this.markdown(s.body) } : s;
      default:
        return s;
    }
  }

  result<T>(next: T): NodeRename<T> | undefined {
    if (!this.changed && this.leftovers === 0) return undefined;
    return { next, counts: this.counts, leftovers: this.leftovers };
  }
}

/** A page with `from` renamed to `to`; `undefined` when it has neither changes nor leftovers. */
export function renamePageBlocks(
  page: Page,
  from: string,
  to: string,
): NodeRename<Page> | undefined {
  const r = new Renamer(from, to);
  const sections = page.sections.map((s) => r.section(s));
  return r.result({ ...page, sections });
}

/** An entry with `from` renamed to `to` in its body and field values. */
export function renameEntryBlocks(
  entry: ContentEntry,
  from: string,
  to: string,
): NodeRename<ContentEntry> | undefined {
  const r = new Renamer(from, to);
  const body =
    entry.body.format === "markdown"
      ? { ...entry.body, value: r.markdown(entry.body.value) }
      : entry.body;
  const fields = entry.fields === undefined ? undefined : r.json(entry.fields);
  return r.result({
    ...entry,
    body,
    ...(fields !== undefined ? { fields: fields as ContentEntry["fields"] } : {}),
  });
}

/** The site with `from` renamed to `to` in its footer region. */
export function renameSiteBlocks(
  site: Site,
  from: string,
  to: string,
): NodeRename<Site> | undefined {
  const footer = site.chrome?.footer;
  const region = footer?.region;
  if (!footer || !region) return undefined;
  const r = new Renamer(from, to);
  const next = r.section(region);
  return r.result({ ...site, chrome: { ...site.chrome, footer: { ...footer, region: next } } });
}
