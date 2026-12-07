/**
 * RFC-0056 §3: WebMCP's declarative attributes, drawn while the page's Forms are tools
 * (`MediaContext.forms.tools`: a published page, forms on, the site's `agents.webmcp` on):
 * - on the `<form>`, `toolname` (unique on the page) and `tooldescription` (the purpose's platform
 *   sentence and the Form's first Heading), and `toolautosubmit` only where `formAutoSubmits`
 *   allows it, which no RFC-0053 purpose does;
 * - on each named field, `toolparamdescription` (its help, else its label; `toolParamAttr`).
 * Otherwise nothing is drawn, so a page without the setting is byte-equal to one before it. The
 * rules are core-ts's `form-tools.ts`; here they meet the node tree. Worker-safe.
 */
import {
  FORM_CONTROLS,
  formAutoSubmits,
  formToolDescription,
  formToolParam,
  type ToolField,
} from "@cloudhal/core-ts/surfaces";
import { escapeHtml } from "../../markdown.ts";
import type { MediaContext } from "../../media.ts";
import type { PrimitiveNode } from "../markup.ts";

type Tree = Pick<PrimitiveNode, "component" | "props" | "children">;

/** What a Form holds, in reading order (its children are already the drawn tree). */
function* held(node: Tree, depth = 0): Generator<Tree> {
  if (depth > 16) return;
  for (const c of node.children as Tree[]) {
    yield c;
    yield* held(c, depth + 1);
  }
}

const text = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

/** The Form's tool attributes for its `<form>`, or "" when its page offers no tools. */
export function formToolAttrs(
  node: Pick<PrimitiveNode, "component" | "props" | "children" | "formRef">,
  media: MediaContext | undefined,
): string {
  const tools = media?.forms?.tools;
  const ref = node.formRef ?? "";
  // the ref without its node: `<surface>:<component>`
  const name = tools?.names.get(ref.slice(ref.indexOf(":") + 1));
  if (!tools || !name || media?.forms?.on !== true) return "";
  let title: string | undefined;
  const fields: ToolField[] = [];
  for (const c of held(node)) {
    if (c.component === "Heading") title ??= text(c.props.text);
    else if (FORM_CONTROLS.has(c.component))
      fields.push({ kind: text(c.props.kind), autocomplete: text(c.props.autocomplete) });
  }
  const purpose = text(node.props.purpose) ?? "";
  const said = formToolDescription({ purpose, site: tools.site, title });
  const auto = formAutoSubmits({ purpose, fields, redirect: text(node.props.redirect) });
  return ` toolname="${name}" tooldescription="${escapeHtml(said)}"${auto ? " toolautosubmit" : ""}`;
}

/** A named field's `toolparamdescription`, or "" when its page offers no tools. */
export function toolParamAttr(
  node: Pick<PrimitiveNode, "props">,
  media: MediaContext | undefined,
): string {
  if (!media?.forms?.tools || media.forms.on !== true) return "";
  const said = formToolParam({ help: node.props.help, label: node.props.label });
  return said ? ` toolparamdescription="${escapeHtml(said)}"` : "";
}
