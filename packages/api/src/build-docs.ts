/**
 * RFC-0054 §3: what Build chat's tiered prompt holds, and the docs a model may ask for.
 *
 * Preselection is deterministic: the index and the core, the chunk of every component already on
 * the page, the topics those chunks need, and the chunk of every entry whose name, aliases or cues
 * appear in the brief. The brief is split into lowercase words by a character scanner, never a
 * pattern over it (hard rule 13). Cues are English; other languages rely on the page's own
 * components and the docs line. Pure, Worker-safe.
 */
import type { Page } from "@cloudhal/core-contracts";
import {
  type Catalog,
  catalogPromptFor,
  entryChunk,
  PROMPT_TOPICS,
  SPECS,
  type TopicId,
  topicText,
} from "@cloudhal/core-ts/surfaces";

/** Lowercase words of `text`: runs of letters and digits, everything else a break. Linear. */
export function briefWords(text: string): string[] {
  const words: string[] = [];
  let word = "";
  for (const ch of text.toLowerCase()) {
    if (/[\p{L}\p{N}]/u.test(ch)) word += ch;
    else if (word) {
      words.push(word);
      word = "";
    }
  }
  if (word) words.push(word);
  return words;
}

/** Whether the words hold `phrase` (one word, or several in a row). */
function holds(words: readonly string[], set: ReadonlySet<string>, phrase: string): boolean {
  const parts = briefWords(phrase);
  if (parts.length === 1) return set.has(parts[0] as string);
  if (parts.length === 0) return false;
  for (let i = 0; i + parts.length <= words.length; i++)
    if (parts.every((p, j) => words[i + j] === p)) return true;
  return false;
}

/** Every component name used on the page. */
function onPage(page: Page): Set<string> {
  const names = new Set<string>();
  for (const s of page.sections ?? [])
    if (s.kind === "surface") for (const c of s.components) names.add(c.component);
  return names;
}

export interface Preselection {
  readonly components: string[];
  readonly topics: TopicId[];
}

/** The chunks and topics a turn's prompt holds beyond the core (RFC-0054 §3). */
export function preselect(catalog: Catalog, page: Page, brief: string): Preselection {
  const words = briefWords(brief);
  const set = new Set(words);
  const used = onPage(page);
  const components: string[] = [];
  for (const e of catalog.entries()) {
    const spec = SPECS.find((s) => s.name === e.name && e.kind === "primitive");
    const names = [e.name, ...(spec?.intent?.aliases ?? []), ...(spec?.intent?.cues ?? [])];
    if (used.has(e.name) || names.some((n) => holds(words, set, n))) components.push(e.name);
  }
  const topics = new Set<TopicId>();
  for (const name of components)
    for (const t of SPECS.find((s) => s.name === name)?.docs?.topics ?? [])
      if (PROMPT_TOPICS.includes(t)) topics.add(t);
  return { components, topics: PROMPT_TOPICS.filter((t) => topics.has(t)) };
}

/** The catalog part of a tiered prompt: the core plus what `preselect` chose. */
export function tieredCatalog(catalog: Catalog, page: Page, brief: string, locale: string): string {
  return catalogPromptFor(catalog, { detail: "core", ...preselect(catalog, page, brief), locale })
    .text;
}

/** How a model asks for docs, in the tiered prompt's "How to work". */
export const DOCS_LINE_RULE =
  '- The catalog below has the core components in full and an index of the rest. If you need the full docs of a component or a topic that is not below, write {"docs":["Carousel","topic:motion"]} (at most 8 names) before your first ops line, then stop and wait: the docs come back and you continue. Once per turn.';

/** The user message that answers a docs line: each chunk or topic, and what was not found. */
export function docsAnswer(catalog: Catalog, names: readonly string[], locale: string): string {
  const parts: string[] = [];
  const missing: string[] = [];
  for (const raw of names) {
    const name = raw.trim();
    const topic = name.startsWith("topic:") ? name.slice(6) : undefined;
    const text =
      topic !== undefined
        ? PROMPT_TOPICS.includes(topic as TopicId)
          ? topicText(topic as TopicId, catalog)
          : undefined
        : (() => {
            const e = catalog.get(name);
            return e ? entryChunk(e, locale) : undefined;
          })();
    if (text) parts.push(text);
    else missing.push(name);
  }
  return [
    "The docs you asked for:",
    ...parts,
    ...missing.map((n) => `not found: ${n}; the index lists every name`),
    "Now write your lines: say, ops, then done. No more docs lines this turn.",
  ].join("\n\n");
}
