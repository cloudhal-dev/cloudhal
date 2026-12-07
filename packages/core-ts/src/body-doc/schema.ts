/**
 * The body editor's schema without React (RFC-0058 §4, phase 0): CommonMark + GFM as the site
 * renders it, `sourceBlock` for anything the editor must not rewrite, and the body directive nodes
 * (RFC-0015). The editor (`@cloudhal/ui/editor`) extends these nodes with its node views; a room
 * uses them as they are to load, check and save a body on the server. Worker-safe: no DOM at
 * import, no React, no Kumo. Every extension is MIT (ADR: no paid Tiptap add-ons).
 */

import { type AnyExtension, Extension, getSchema, Node } from "@tiptap/core";
import Image from "@tiptap/extension-image";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import type { Schema } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";
import { writeDirective } from "../directives.ts";

/** Link targets the site keeps (the renderer's `safeHref`, plus `asset:` media links). */
export function allowedHref(url: string): boolean {
  const value = url.replace(/[\t\n\r]/g, "").trim();
  if (/^(https?:|mailto:|tel:|asset:)/i.test(value)) return true;
  return !/^[a-z][a-z0-9+.-]*:/i.test(value) && !/^[/\\]{2}/.test(value);
}

/**
 * A block kept exactly as written: raw HTML, link definitions, or markdown the editor would
 * change the meaning of. It serializes to its own bytes.
 */
export const SourceBlockNode = Node.create({
  name: "sourceBlock",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes() {
    return { markdown: { default: "" } };
  },
  parseHTML() {
    return [{ tag: "div[data-source-block]" }];
  },
  renderHTML({ node }) {
    return ["div", { "data-source-block": "" }, ["pre", {}, String(node.attrs.markdown ?? "")]];
  },
  renderMarkdown(node) {
    return String(node.attrs?.markdown ?? "");
  },
});

type Props = Record<string, unknown>;

const directiveAttributes = () => ({
  name: { default: "" },
  props: { default: {} },
});

/** `::name{…}`: a body directive with no inner text (RFC-0015). */
export const DirectiveLeafNode = Node.create({
  name: "directiveLeaf",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes: directiveAttributes,
  parseHTML() {
    return [{ tag: "div[data-directive-leaf]" }];
  },
  renderHTML({ node }) {
    return ["div", { "data-directive-leaf": String(node.attrs.name ?? "") }];
  },
  renderMarkdown(node) {
    return writeDirective(String(node.attrs?.name ?? ""), (node.attrs?.props ?? {}) as Props);
  },
});

/**
 * `:::name{…}` … `:::`: a directive wrapping markdown. `base` holds what the codec needs to keep
 * the untouched inner blocks' bytes (`codec.ts`); it is never rendered.
 */
export const DirectiveContainerNode = Node.create({
  name: "directiveContainer",
  group: "block",
  content: "block+",
  defining: true,
  isolating: true,
  draggable: false,
  addAttributes() {
    return { ...directiveAttributes(), base: { default: null, rendered: false } };
  },
  parseHTML() {
    return [{ tag: "div[data-directive-container]" }];
  },
  renderHTML({ node }) {
    return ["div", { "data-directive-container": String(node.attrs.name ?? "") }, 0];
  },
  renderMarkdown(node, helpers) {
    const inner = (node.content ?? []).map((child) => helpers.renderChildren([child]).trimEnd());
    return writeDirective(
      String(node.attrs?.name ?? ""),
      (node.attrs?.props ?? {}) as Props,
      inner.filter(Boolean).join("\n\n"),
    );
  },
});

/** The block types a body's top level holds: each one carries its store block id (`blockId`). */
export const TOP_LEVEL_TYPES = [
  "paragraph",
  "heading",
  "blockquote",
  "bulletList",
  "orderedList",
  "taskList",
  "codeBlock",
  "horizontalRule",
  "table",
  "image",
  "sourceBlock",
  "directiveLeaf",
  "directiveContainer",
] as const;

/**
 * `blockId` on top-level blocks (RFC-0058 §4): the store's `blk_…` id of the block (RFC-0014 §3),
 * so a step maps to the blocks it touches. Never rendered and never written to markdown.
 */
export const BlockIds = Extension.create({
  name: "blockIds",
  addGlobalAttributes() {
    return [
      {
        types: [...TOP_LEVEL_TYPES],
        attributes: { blockId: { default: null, rendered: false, keepOnSplit: false } },
      },
    ];
  },
});

/** Nodes the editor replaces with versions that draw themselves (same name, same schema). */
export interface BodyNodeOverrides {
  sourceBlock?: AnyExtension;
  directiveLeaf?: AnyExtension;
  directiveContainer?: AnyExtension;
  image?: AnyExtension;
}

/**
 * The schema shared by the editor, its markdown codec and the room. The editor passes its node
 * views in `nodes` and adds its own editing extensions (placeholder, slash menu) after these.
 */
export function bodyExtensions(nodes: BodyNodeOverrides = {}): AnyExtension[] {
  return [
    StarterKit.configure({
      // Markdown has no underline; the renderer would show it as literal `<u>`.
      underline: false,
      link: {
        openOnClick: false,
        autolink: true,
        linkOnPaste: true,
        protocols: ["asset"],
        isAllowedUri: (url) => allowedHref(url),
        shouldAutoLink: (url) => allowedHref(url),
      },
    }),
    TableKit.configure({ table: { resizable: false } }),
    TaskList,
    TaskItem.configure({ nested: true }),
    nodes.image ?? Image.configure({ inline: false, allowBase64: true }),
    nodes.sourceBlock ?? SourceBlockNode,
    nodes.directiveLeaf ?? DirectiveLeafNode,
    nodes.directiveContainer ?? DirectiveContainerNode,
    BlockIds,
  ];
}

let shared: Schema | undefined;

/** The body schema (built once per isolate). */
export function bodySchema(): Schema {
  shared ??= getSchema(bodyExtensions());
  return shared;
}
