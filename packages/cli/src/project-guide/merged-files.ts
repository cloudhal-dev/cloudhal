/**
 * The tool-owned parts of two merged files (RFC-0049 §4): the AGENTS.md block between its markers
 * and the CLAUDE.md `@AGENTS.md` line. Text outside them is the owner's and is kept byte for byte.
 * Markers are found with `indexOf` after a length check, never a regex (hard rule 13).
 *
 * Pure (relative imports only), like `agent-rules.ts`.
 */
import { RULES_BEGIN_PREFIX, RULES_END } from "./agent-rules.ts";

/** Far above any real AGENTS.md or CLAUDE.md; a larger one is refused, not scanned. */
export const MERGED_FILE_MAX_CHARS = 1024 * 1024;
export const CLAUDE_IMPORT = "@AGENTS.md";

export class ProjectGuideError extends Error {
  override readonly name = "ProjectGuideError";
}

function positions(text: string, needle: string): number[] {
  const out: number[] = [];
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length))
    out.push(at);
  return out;
}

function checkSize(file: string, text: string): void {
  if (text.length > MERGED_FILE_MAX_CHARS)
    throw new ProjectGuideError(
      `${file} is over ${MERGED_FILE_MAX_CHARS} characters: left as it is`,
    );
}

/**
 * AGENTS.md with `block` (BEGIN marker to END marker) in place: between the existing markers, or
 * appended when there are none. Throws, so nothing is written, on two BEGIN markers, an END marker
 * without its BEGIN, or a BEGIN without an END after it.
 */
export function upsertAgentRules(existing: string | undefined, block: string): string {
  if (existing === undefined || existing === "") return `${block}\n`;
  checkSize("AGENTS.md", existing);
  const begins = positions(existing, RULES_BEGIN_PREFIX);
  const ends = positions(existing, RULES_END);
  if (begins.length > 1)
    throw new ProjectGuideError(
      `AGENTS.md has ${begins.length} cloudhal-agent-rules BEGIN markers: keep one block, then run again`,
    );
  const [begin] = begins;
  if (begin === undefined) {
    if (ends.length)
      throw new ProjectGuideError(
        "AGENTS.md has a cloudhal-agent-rules END marker without its BEGIN marker: remove it, then run again",
      );
    const base = existing.endsWith("\n") ? existing : `${existing}\n`;
    return `${base}\n${block}\n`;
  }
  const [end] = ends;
  if (ends.length !== 1 || end === undefined || end < begin)
    throw new ProjectGuideError(
      "AGENTS.md's cloudhal-agent-rules block has no single END marker after its BEGIN marker: fix the markers, then run again",
    );
  return existing.slice(0, begin) + block + existing.slice(end + RULES_END.length);
}

/** CLAUDE.md with the `@AGENTS.md` line: added once at the end, never replacing the file. */
export function withClaudeImport(existing: string | undefined): string {
  if (existing === undefined || existing === "") return `${CLAUDE_IMPORT}\n`;
  checkSize("CLAUDE.md", existing);
  if (existing.split("\n").some((line) => line.trim() === CLAUDE_IMPORT)) return existing;
  const base = existing.endsWith("\n") ? existing : `${existing}\n`;
  return `${base}${CLAUDE_IMPORT}\n`;
}
