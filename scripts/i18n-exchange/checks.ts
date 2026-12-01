/**
 * What `pnpm i18n:import` checks in each translated message before it reaches a catalog
 * (ADR-0034, docs/guides/translations-weblate.md §4). Translations come from people on Hosted
 * Weblate and from machine drafts, so each one is held to its English source:
 *
 * - **Arguments** match English's by name and by kind. Every `{name}` English uses must be used
 *   and no other: a dropped `{type}` would hide what is deleted, an unknown one renders as
 *   nothing. Arguments inside plural and select branches count as one set for the message, and
 *   `#` inside a plural is the plural's own number. A select stays a select with every English
 *   option; a number may be printed plainly (`{count} 件`) and a plain value may choose a plural
 *   (`{days, plural, …}`), as RFC-0032 §5 has always allowed.
 * - **Length**: at most four times English plus 200 characters, checked before any parsing.
 * - **Links**: no `http://`, `https://` or `www.` unless English has one.
 *
 * The argument rule is `argumentProblems` in `@cloudhal/messages/compile`, which Studio's catalog
 * test (`i18n-messages.test.ts`) runs on every built catalog too. Pure functions with linear-time
 * scans only (AGENTS.md rule 13): the input is untrusted.
 */
import { argumentProblems, compileMessage } from "../../packages/messages/src/compile.ts";
import type { Compiled } from "../../packages/messages/src/model.ts";

/** A translation may be this many times as long as English… */
export const LENGTH_FACTOR = 4;
/** …plus this many characters (short labels grow most). */
export const LENGTH_SLACK = 200;

export { argumentProblems };

export const maxLength = (english: string) => LENGTH_FACTOR * english.length + LENGTH_SLACK;

/** A link: fixed alternatives, no quantified run, so one pass over the text. */
const LINK = /https?:\/\/|www\./i;
export const hasLink = (text: string) => LINK.test(text);

/** Why `translated` may not stand for `english` in a catalog (empty: it may). */
export function messageProblems(english: string, translated: string): string[] {
  const limit = maxLength(english);
  if (translated.length > limit)
    return [`is ${translated.length} characters, at most ${limit} (4 × English + 200)`];
  let compiled: Compiled;
  try {
    compiled = compileMessage(translated);
  } catch (error) {
    return [`is not valid ICU: ${(error as Error).message}`];
  }
  const problems = argumentProblems(compileMessage(english), compiled);
  if (hasLink(translated) && !hasLink(english))
    problems.push("has a link (http://, https:// or www.) that English does not");
  return problems;
}

/** `text` cut to `max` characters for a report line, so a huge key cannot flood it. */
export const clip = (text: string, max = 120) =>
  text.length > max ? `${text.slice(0, max)}… (${text.length} characters)` : text;
