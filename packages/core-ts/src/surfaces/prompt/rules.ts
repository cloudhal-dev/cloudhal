/**
 * The core tier's fixed rules (RFC-0054 §2): the format, ids, children, props, data, images and
 * links, markdown and editing, plus RFC-0051 §1's tier lines. Rules no check can enforce stay
 * here, whatever an agent asks for (invariant 3). The long rule lines live in `topics.ts`.
 */
import type { Catalog } from "../catalog/index.ts";
import { catalogEntryMeta } from "../catalog/version.ts";
import { SURFACE_LIMITS } from "../shared.ts";
import { deprecatedProps } from "./describe.ts";

/**
 * RFC-0051 §1: tier lines before the components, only when some entry needs one: a rule to prefer
 * stable entries, and every deprecated component or prop collapsed into one "Do not use" line.
 */
export function tierLines(catalog: Catalog): string[] {
  const entries = catalog.entries();
  const lines: string[] = [];
  if (entries.some((e) => catalogEntryMeta(e).stability === "experimental"))
    lines.push(
      "Prefer stable components: those marked experimental may change in a minor release.",
    );
  const avoid = entries.flatMap((e) => {
    const m = catalogEntryMeta(e);
    if (m.stability !== "deprecated") return deprecatedProps(e);
    return [`${e.name}${m.replacement ? ` → ${m.replacement}` : ""}`];
  });
  if (avoid.length) lines.push(`Do not use: ${avoid.join(", ")}.`);
  return lines;
}

/** The core rules, after the header. */
export function coreRules(catalog: Catalog): string[] {
  return [
    "A surface is a page section that describes UI as data, never code:",
    `{"id":"sec_<6-32 letters or digits>","kind":"surface","catalog":"${catalog.id}","components":[…],"data":{…}}`,
    "",
    "## Rules",
    '- `components` is a flat list. One component has id "root". Ids match [a-z][a-z0-9-]{0,40} and are unique in the surface.',
    "- `children` lists ids of other components in the same surface; each component has at most one parent. Nest at most " +
      `${SURFACE_LIMITS.depth} deep; at most ${SURFACE_LIMITS.components} components.`,
    "- `props` follow the component's props below. Any prop may instead be bound to the data model: " +
      '{"path":"/json/pointer"}, or computed by a named function: {"call":"formatDate","args":{"value":{"path":"/d"},"style":"long"}}.',
    `- \`data\` is JSON (≤ ${SURFACE_LIMITS.dataBytes / 1024} KB).`,
    "- Images only from the media library: `asset:<id>`. Links: https, mailto, tel, /site-paths or #anchors.",
    "- Text props take markdown where marked `markdown`; never HTML.",
    "- Don't fake a component with Markdown or Text: a table is a Table, a choice is a Toggle or RadioGroup.",
    "- Site navigation is chrome (`set_chrome`), never a surface menu.",
    "",
    "## Editing",
    "Change a page with RFC 6902 JSON Patch operations on /title, /sections and /seo, e.g.",
    '{"op":"add","path":"/sections/-","value":{…surface…}} or {"op":"add","path":"/sections/0/components/-","value":{…component…}} then add its id to a parent\'s children.',
    "Failed operations come back as VALIDATION_FAILED with a JSON Pointer; fix that part and send again.",
  ];
}
