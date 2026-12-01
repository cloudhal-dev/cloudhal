/**
 * What `pnpm i18n:import` reports when it cannot import everything (ADR-0034, the Weblate guide
 * §4): a language whose catalog fails a check is skipped whole and keeps main's catalogs, the
 * other languages are still written, and a folder that is no registered language is named
 * rather than ignored. The report goes into the import pull request and the job summary, so
 * every untrusted string in it is clipped and fenced.
 */
import { existsSync, readdirSync } from "node:fs";
import { clip } from "./checks.ts";

/** Folders in `out` that are no registered language (a typo, or a language never added). */
export function unregisteredFolders(out: string, known: readonly string[]): string[] {
  if (!existsSync(out)) return [];
  return readdirSync(out, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !known.includes(d.name))
    .map((d) => d.name)
    .sort();
}

/** The exit code when some languages were skipped but the others were imported. */
export const PARTIAL_EXIT = 3;

export interface ImportOutcome {
  imported: string[];
  /** Languages left as they were, with why (`importLocale`'s errors). */
  skipped: { locale: string; errors: string[] }[];
  unregistered: string[];
}

/** At most this many problems per language in the report; the log has them all. */
const REPORT_ERRORS = 40;

/** The import's report as Markdown, for the import pull request and the job summary. */
export function reportOf(outcome: ImportOutcome): string {
  if (!outcome.skipped.length && !outcome.unregistered.length) return "";
  const lines = ["### Not imported", ""];
  if (outcome.skipped.length)
    lines.push(
      "These languages keep main's catalogs; their translations on Weblate need fixing first:",
      "",
    );
  for (const { locale, errors } of outcome.skipped) {
    const shown = errors.slice(0, REPORT_ERRORS).map((e) => clip(e, 300));
    if (errors.length > shown.length) shown.push(`… and ${errors.length - shown.length} more`);
    lines.push(
      `- \`${locale}\` (${errors.length} ${errors.length === 1 ? "problem" : "problems"}):`,
      "",
      fenced(shown.join("\n")),
      "",
    );
  }
  if (outcome.unregistered.length)
    lines.push(
      "Folders that are no registered language (`apps/studio/src/i18n/locales.ts`), not imported:",
      "",
      fenced(outcome.unregistered.map((l) => clip(l, 80)).join("\n")),
      "",
    );
  return `${lines.join("\n")}\n`;
}

/** `text` as a fenced block no line of it can close: untrusted text renders as plain text. */
export function fenced(text: string): string {
  let longest = 0;
  let run = 0;
  for (const ch of text) {
    run = ch === "~" ? run + 1 : 0;
    if (run > longest) longest = run;
  }
  const fence = "~".repeat(Math.max(3, longest + 1));
  return `${fence}text\n${text}\n${fence}`;
}
