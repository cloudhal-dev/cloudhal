/**
 * RFC-0054 §8: a primitive's reference page (`docs/catalog/components/<Name>.md`), from its spec
 * alone: summary, version and tier, intent, props, children, example, parts and states (RFC-0052),
 * accessibility, without JavaScript, and what not to do. Pure and Worker-safe; the docs site and
 * the shipped files read the same text.
 */
import { localized, type PropSchema } from "../../blocks.ts";
import type { PrimitiveSpec } from "../catalog/spec.ts";
import { describeProp } from "../prompt/index.ts";

/** A table cell: one line, with `|` escaped. */
const cell = (s: string) => s.replaceAll("\n", " ").replaceAll("|", "\\|");

/** `values` of a prop as the prompt writes them, without the leading `name: `. */
function values(name: string, s: PropSchema, required: boolean): string {
  return describeProp(name, s, required).slice(name.length + 2);
}

function propsSection(spec: PrimitiveSpec): string[] {
  const entries = Object.entries(spec.props.properties);
  if (!entries.length) return ["None."];
  const required = spec.props.required ?? [];
  return [
    "| Prop | Values | Description |",
    "|---|---|---|",
    ...entries.map(([k, v]) => {
      const text = localized(v.description ?? v.title, "en") ?? "";
      return `| \`${k}\` | ${cell(values(k, v, required.includes(k)))} | ${cell(text)} |`;
    }),
  ];
}

function childrenLine(spec: PrimitiveSpec): string {
  if (spec.children === "none") return "None: it is a leaf.";
  if (spec.children === "any") return "Any components.";
  return `Only ${spec.children.map((c) => `[${c}](${c}.md)`).join(", ")}.`;
}

/** One row per part: its `data-slot`, element, role and presence states. */
function partRows(spec: PrimitiveSpec, parts: Readonly<Record<string, unknown>>): string[] {
  return Object.entries(parts).map(([name, p]) => {
    if (p === null) return `| ${name} | – | removed | | |`;
    const part = p as PrimitiveSpec["parts"][string];
    const slot = name === "root" ? spec.slot : `${spec.slot}-${name}`;
    const states = [
      ...(part.states ?? []).map((s) => `data-${s}`),
      ...(part.native ?? []).map((s) => `:${s}`),
      ...(part.orientation ? ["data-orientation"] : []),
    ];
    return `| ${name} | \`${slot}\` | \`${part.tag}\` | ${part.role ?? ""} | ${states.join(", ")} |`;
  });
}

function partsSection(spec: PrimitiveSpec): string[] {
  const head = ["| Part | data-slot | Element | Role | States |", "|---|---|---|---|---|"];
  const out = [
    "Themes style parts by `data-slot` under `.ch-surface` or `.ch-kit` (RFC-0052 §3).",
    "",
    ...head,
    ...partRows(spec, spec.parts),
  ];
  const v2 = spec.markupParts?.[2];
  if (v2)
    out.push(
      "",
      "In markup 2 (a theme's `markup: 2`), these parts differ:",
      "",
      ...head,
      ...partRows(spec, v2),
    );
  return out;
}

function intentSection(spec: PrimitiveSpec): string[] {
  const intent = spec.intent;
  if (!intent) return [];
  const out = ["## When to use", "", ...intent.needs.map((n) => `- To ${n}.`)];
  if (intent.not) out.push("", `Not for: ${intent.not}.`);
  if (intent.aliases?.length)
    out.push("", `Also called: ${intent.aliases.join(", ")} (written as ${spec.name}).`);
  if (spec.docs?.topics?.length)
    out.push("", `Read with the topics: ${spec.docs.topics.map((t) => `\`${t}\``).join(", ")}.`);
  return [...out, ""];
}

/** `docs/catalog/components/<Name>.md`. */
export function componentDoc(spec: PrimitiveSpec): string {
  const docs = spec.docs;
  const example = { id: spec.name.toLowerCase(), component: spec.name, ...spec.example };
  const lines = [
    `# ${spec.name}`,
    "",
    `> ${docs?.summary ?? localized(spec.description, "en")}`,
    "",
    `Since catalog ${spec.since} · ${spec.stability} · ${spec.category} · ${docs?.tier ?? "extended"} tier`,
    "",
    ...intentSection(spec),
    "## Props",
    "",
    ...propsSection(spec),
    "",
    "## Children",
    "",
    childrenLine(spec),
    "",
    "## Example",
    "",
    "```json",
    JSON.stringify(example),
    "```",
    "",
    "## Parts and states",
    "",
    ...partsSection(spec),
    "",
  ];
  if (docs)
    lines.push("## Accessibility", "", docs.a11y, "", "## Without JavaScript", "", docs.noJs, "");
  if (docs?.dont?.length) lines.push("## Don't", "", ...docs.dont.map((d) => `- ${d}`), "");
  return lines.join("\n");
}
