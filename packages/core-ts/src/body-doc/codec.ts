/**
 * Markdown ↔ editor document (RFC-0014 phase 1), shared by `MarkdownEditor` and the room
 * (RFC-0058 §4). Loading builds the document
 * block by block: a block the editor would change the meaning of (task-list syntax it lacks, raw
 * HTML, link definitions, anything `isLossy` flags) becomes a `sourceBlock` that carries its exact
 * markdown, so nothing is ever silently dropped. Saving writes back only the blocks that changed.
 *
 * Body directives (RFC-0015) load as `directiveLeaf` / `directiveContainer` nodes; a container's
 * inner text loads block by block the same way, and keeps the bytes of its untouched blocks.
 */
import type { AnyExtension, JSONContent } from "@tiptap/core";
import { MarkdownManager } from "@tiptap/markdown";
import { parseDirective, writeDirective } from "../directives.ts";
import { isLossy, mergeBlocks, type SplitMarkdown, splitMarkdown } from "./merge.ts";
import { bodyExtensions } from "./schema.ts";

/** Block types the editor never models: kept verbatim as source blocks. */
const SOURCE_ONLY = new Set(["html", "def"]);
/**
 * A ```surface fence (RFC-0020 §5): generative UI whose info string carries its id and catalog.
 * A code block would keep only the first word of that string, so the fence stays verbatim.
 */
const SURFACE_FENCE = /^ {0,3}(?:`{3,}|~{3,})[ \t]*surface(?:\s|$)/;

/** What `load` returns: the editor document, and what `save` needs to keep untouched blocks. */
export interface LoadedMarkdown {
  doc: JSONContent;
  base: { split: SplitMarkdown; normalized: string[] };
}

export interface MarkdownCodec {
  load(markdown: string): LoadedMarkdown;
  save(doc: JSONContent, base: LoadedMarkdown["base"]): string;
  /** One top-level node as markdown (what `save` compares). */
  block(node: JSONContent): string;
}

/**
 * A table as people write it (`| a | b |`, `|:---|---:|`), not padded to its widest cell: an
 * edited cell then changes one line of the stored markdown, not every line.
 */
export function compactTable(markdown: string): string {
  return markdown
    .split("\n")
    .map((line) => {
      if (!line.trimStart().startsWith("|")) return line;
      const cells = line
        .trim()
        .slice(1, -1)
        .split(/(?<!\\)\|/);
      const delimiter = cells.every((c) => /^\s*:?-+:?\s*$/.test(c));
      const out = cells.map((c) => {
        const v = c.trim();
        return delimiter ? `${v.startsWith(":") ? ":" : ""}---${v.endsWith(":") ? ":" : ""}` : v;
      });
      return `| ${out.join(" | ")} |`;
    })
    .join("\n");
}

export function createMarkdownCodec(extensions: AnyExtension[]): MarkdownCodec {
  const manager = new MarkdownManager({ extensions });

  const block = (node: JSONContent): string => {
    if (node.type === "directiveContainer") {
      const base = node.attrs?.base as LoadedMarkdown["base"] | null | undefined;
      const children = (node.content ?? []).map(block);
      const inner = base
        ? mergeBlocks(base.split, base.normalized, children)
        : children.filter((c) => c !== "").join("\n\n");
      return writeDirective(
        String(node.attrs?.name ?? ""),
        (node.attrs?.props ?? {}) as Record<string, unknown>,
        inner,
      );
    }
    // Footnote references and definitions (`[^1]`, `[^1]: …`) are markdown the serializer
    // would escape into plain brackets.
    const text = manager
      .serialize({ type: "doc", content: [node] })
      .trimEnd()
      .replace(/\\\[\^([\w-]{1,40})\\\]/g, "[^$1]");
    return node.type === "table" ? compactTable(text.trimStart()) : text;
  };

  /**
   * What the serializer writes for a parsed node, or nothing when it cannot (Tiptap parses an
   * empty ordered item, `1.`, into an item with no paragraph, which its serializer throws on): the
   * block is then kept as source, like any block the editor would change.
   */
  const writtenOrNothing = (node: JSONContent): string | undefined => {
    try {
      return block(node);
    } catch {
      return undefined;
    }
  };

  const loadUnits = (
    markdown: string,
  ): { content: JSONContent[]; base: LoadedMarkdown["base"] } => {
    const split = splitMarkdown(markdown);
    const content: JSONContent[] = [];
    const normalized: string[] = [];
    for (const unit of split.units) {
      const source = unit.raw.trimEnd();
      const sourceNode: JSONContent = { type: "sourceBlock", attrs: { markdown: source } };
      const directive = unit.type.startsWith("directive:") ? parseDirective(source) : undefined;
      if (directive) {
        const attrs = { name: directive.name, props: { ...directive.attrs } };
        let node: JSONContent;
        if (directive.content === undefined) node = { type: "directiveLeaf", attrs };
        else {
          const inner = loadUnits(directive.content);
          node = {
            type: "directiveContainer",
            attrs: { ...attrs, base: inner.base },
            content: inner.content.length ? inner.content : [{ type: "paragraph" }],
          };
        }
        content.push(node);
        normalized.push(block(node));
        continue;
      }
      if (SOURCE_ONLY.has(unit.type) || (unit.type === "code" && SURFACE_FENCE.test(source))) {
        content.push(sourceNode);
        normalized.push(source);
        continue;
      }
      const nodes = (manager.parse(unit.raw).content ?? []).filter(
        (n) => !(n.type === "paragraph" && !n.content?.length),
      );
      const node = nodes.length === 1 ? (nodes[0] as JSONContent) : undefined;
      const written = node ? writtenOrNothing(node) : undefined;
      if (!node || written === undefined || isLossy(unit.raw, written)) {
        content.push(sourceNode);
        normalized.push(source);
      } else {
        content.push(node);
        normalized.push(written);
      }
    }
    return { content, base: { split, normalized } };
  };

  return {
    block,
    load(markdown) {
      const { content, base } = loadUnits(markdown);
      return {
        doc: { type: "doc", content: content.length ? content : [{ type: "paragraph" }] },
        base,
      };
    },
    save(doc, base) {
      const current = (doc.content ?? []).map(block);
      return mergeBlocks(base.split, base.normalized, current);
    },
  };
}

let shared: MarkdownCodec | undefined;

/** The codec over `bodyExtensions()`, the room's (built once per isolate, like `bodySchema`). */
export function bodyCodec(): MarkdownCodec {
  shared ??= createMarkdownCodec(bodyExtensions());
  return shared;
}
