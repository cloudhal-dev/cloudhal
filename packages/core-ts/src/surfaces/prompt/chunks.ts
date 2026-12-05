/**
 * One chunk per catalog entry (RFC-0054 §2): its heading line, props and example as the prompt
 * always wrote them, then the paragraph some components carry (Chart, Table, Scrolly, Carousel),
 * what it is not for and what not to do. And its one line in the index tier. Pure, Worker-safe.
 */
import { localized } from "../../blocks.ts";
import { type CatalogEntry, childRule } from "../catalog/index.ts";
import type { PrimitiveSpec } from "../catalog/spec.ts";
import { SPECS } from "../catalog/specs/index.ts";
import { catalogEntryMeta } from "../catalog/version.ts";
import { describeProp, liveProps } from "./describe.ts";

/** A built-in primitive's spec, for its intent and docs; theme blocks have none. */
export function specOfEntry(e: CatalogEntry): PrimitiveSpec | undefined {
  return e.kind === "primitive" ? SPECS.find((s) => s.name === e.name) : undefined;
}

/** The paragraphs that were rule lines and belong to one component. */
const PARAGRAPHS: Readonly<Record<string, string>> = {
  Chart:
    '- Charts: a Chart draws rows from the surface\'s data, e.g. {"id":"c","component":"Chart","props":{"kind":"bar","title":"Readers per month","data":{"path":"/months"},"x":"month","series":[{"field":"readers","label":"Readers"}]}} with "data":{"months":[{"month":"Jan","readers":1200},…]}. Use one only when the numbers are the point; bar for comparing, line or area for change over time, donut for parts of a whole (one series, at most six parts).',
  Table:
    '- Tables: a Table shows rows from the surface\'s data. Formats: text, number, currency, percent, date. At most 8 columns; on phones each row becomes a card of every column, so with more than four give the ones a phone reader can skip "hideOnPhone":true (the first column always shows: it names the row).',
  Scrolly:
    'Scroll story: a Scrolly holds one child that stays in view (a Chart, a Stat, an Image or a Stack of them), then 2–12 Step children with the text; the step being read (1, 2, …) is written to its "step" binding, so the first child changes with it: {"visible":{"eq":[{"path":"/step"},2]}} or {"call":"choose","args":{"value":{"path":"/step"},"cases":{"1":…,"2":…}}}. Put the starting step in the data ({"step":1}). ScrollProgress shows how far the reader is (placement page or section).',
  Carousel:
    "Carousel (RFC-0027): give each slide a label naming what it shows. hero and gallery need aspect, and a hero's slide 1 matters most; a rail wants peek s so readers see there is more; each gallery slide holds an Image. Prefer a static hero (a Band); use a hero carousel only for 2–5 equally important messages; every slide's content must also be reachable elsewhere. A hero may loop; autoplay (slow 8 s, normal 6 s) stays off unless the owner asks — it then plays only where motion allows, stops for good when the reader touches it, and one per page.",
};

function kidsOf(e: CatalogEntry): string {
  const rule = childRule(e);
  if (rule === "none") return "no children";
  if (rule === "any") return "children: any";
  return `children: ${rule.join(", ")}`;
}

/** An entry's chunk: heading, props, example, then its paragraph, `not` and `dont` lines. */
export function entryChunk(e: CatalogEntry, locale: string): string {
  const tier = catalogEntryMeta(e).stability;
  const desc = localized(e.type.description, locale);
  const lines = [
    `### ${e.name} (${e.kind === "primitive" ? e.type.category : "block"}; ${kidsOf(e)}${tier === "experimental" ? "; experimental" : ""})${desc ? ` — ${desc}` : ""}`,
  ];
  const props = liveProps(e.schema.properties).map(([k, v]) =>
    describeProp(k, v, e.schema.required?.includes(k) ?? false),
  );
  lines.push(props.length ? `props: ${props.join("; ")}` : "props: none");
  lines.push(
    `example: ${JSON.stringify({ id: e.name.toLowerCase(), component: e.name, props: e.type.example.props })}`,
  );
  const paragraph = Object.hasOwn(PARAGRAPHS, e.name) ? PARAGRAPHS[e.name] : undefined;
  if (paragraph) lines.push(paragraph);
  const spec = specOfEntry(e);
  if (spec?.intent?.not) lines.push(`Not for: ${spec.intent.not}.`);
  // A paragraph already says what not to do; elsewhere the docs' `dont` lines do.
  if (!paragraph) for (const d of spec?.docs?.dont ?? []) lines.push(d.endsWith(".") ? d : `${d}.`);
  return lines.join("\n");
}

/** The first sentence of a theme block's description, cut at 90 bytes. */
function firstSentence(text: string): string {
  const end = text.indexOf(". ");
  const s = end < 0 ? text : text.slice(0, end + 1);
  const bytes = new TextEncoder().encode(s);
  if (bytes.length <= 90) return s;
  return `${new TextDecoder().decode(bytes.slice(0, 87)).replace(/\uFFFD$/, "")}…`;
}

/** An entry's index line: `Name — needs[0]`, plus `(only TabPanel)` for a list child rule. */
export function indexLine(e: CatalogEntry, locale: string): string {
  const spec = specOfEntry(e);
  const why = spec?.intent?.needs[0] ?? firstSentence(localized(e.type.description, locale));
  const rule = childRule(e);
  const only = Array.isArray(rule) ? ` (only ${rule.join(", ")})` : "";
  const flag = catalogEntryMeta(e).stability === "experimental" ? " [experimental]" : "";
  return `- ${e.name}${why ? ` — ${why}` : ""}${only}${flag}`;
}
