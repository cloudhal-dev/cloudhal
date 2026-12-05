/**
 * The model prompt generated from the catalog (RFC-0020 §2), in tiers (RFC-0054 §2):
 * - `index`: the header, RFC-0051's tier lines and one line per entry (`Name — what it is for`);
 * - `core`: the index, the fixed rules (`rules.ts`) and the chunk of every `tier: "core"` entry;
 * - on demand: one chunk per entry (`chunks.ts`) and per topic (`topics.ts`);
 * - `full`: core, then every other chunk and every topic. `catalogPrompt` returns it.
 * Tiers decide only what an agent reads: the same checks run whatever it read. Pure, Worker-safe.
 */
import type { Catalog, CatalogEntry } from "../catalog/index.ts";
import type { TopicId } from "../catalog/intent.ts";
import { CATALOG_VERSION, catalogEntryMeta } from "../catalog/version.ts";
import { estimateTokens } from "./budget.ts";
import { entryChunk, indexLine, specOfEntry } from "./chunks.ts";
import { coreRules, tierLines } from "./rules.ts";
import { PROMPT_TOPICS, topicText } from "./topics.ts";

export { estimateTokens, PROMPT_CAPS, utf8Length } from "./budget.ts";
export { entryChunk, indexLine } from "./chunks.ts";
export { describeProp } from "./describe.ts";
export { PROMPT_TOPICS, topicText } from "./topics.ts";

export type PromptDetail = "index" | "core" | "full";

export interface CatalogPromptOptions {
  readonly detail: PromptDetail;
  /** On-demand chunks by name; unknown names are reported, not thrown. */
  readonly components?: readonly string[];
  readonly topics?: readonly TopicId[];
  readonly locale?: string;
}

export interface CatalogPromptResult {
  readonly text: string;
  readonly included: { components: string[]; topics: TopicId[] };
  readonly unknown: string[];
  /** `estimateTokens(text)`. */
  readonly tokens: number;
}

/** Entries an agent may be offered: deprecated ones only appear in the "Do not use" line. */
const offered = (catalog: Catalog) =>
  catalog.entries().filter((e) => catalogEntryMeta(e).stability !== "deprecated");

const isCore = (e: CatalogEntry) => specOfEntry(e)?.docs?.tier === "core";

/** The index tier: the header, tier lines and one line per entry. */
function indexTier(catalog: Catalog, locale: string): string[] {
  return [
    `# Cloudhal surfaces — catalog ${catalog.id} · core ${CATALOG_VERSION}`,
    "",
    "## Index",
    ...tierLines(catalog),
    ...offered(catalog).map((e) => indexLine(e, locale)),
  ];
}

/** `components` and `topics` an agent asked for, against the catalog's names and the topics. */
function requested(catalog: Catalog, o: CatalogPromptOptions, skip: ReadonlySet<string>) {
  const unknown: string[] = [];
  const components: string[] = [];
  for (const name of o.components ?? []) {
    const e = catalog.get(name);
    if (!e) unknown.push(name);
    else if (!skip.has(e.name) && !components.includes(e.name)) components.push(e.name);
  }
  const topics: TopicId[] = [];
  for (const t of o.topics ?? []) {
    if (!PROMPT_TOPICS.includes(t)) unknown.push(`topic:${t}`);
    else if (!topics.includes(t)) topics.push(t);
  }
  return { components, topics, unknown };
}

/** The prompt at a detail, with the chunks and topics asked for. */
export function catalogPromptFor(catalog: Catalog, o: CatalogPromptOptions): CatalogPromptResult {
  const locale = o.locale ?? "en";
  const lines = indexTier(catalog, locale);
  const inCore =
    o.detail === "index" ? [] : offered(catalog).filter((e) => o.detail === "full" || isCore(e));
  if (o.detail !== "index")
    lines.push(
      "",
      ...coreRules(catalog),
      "",
      "## Components",
      ...inCore.map((e) => entryChunk(e, locale)),
    );
  const shown = new Set(inCore.map((e) => e.name));
  const asked = requested(catalog, o, shown);
  const topics = o.detail === "full" ? [...PROMPT_TOPICS] : asked.topics;
  if (asked.components.length && o.detail !== "full")
    lines.push(
      "",
      "## Components asked for",
      ...asked.components.map((n) => entryChunk(catalog.get(n) as CatalogEntry, locale)),
    );
  for (const t of topics) lines.push("", topicText(t, catalog) ?? "");
  const text = lines.join("\n");
  return {
    text,
    included: { components: [...shown, ...asked.components], topics },
    unknown: asked.unknown,
    tokens: estimateTokens(text),
  };
}

/** The whole prompt (`full`): what `get_catalog` and Build chat send by default. */
export function catalogPrompt(catalog: Catalog, locale = "en"): string {
  return catalogPromptFor(catalog, { detail: "full", locale }).text;
}
