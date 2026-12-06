/**
 * RFC-0055 §9: WebVTT caption files (`text/vtt`), the caption tracks of the Video primitive. The
 * sniff recognises the `WEBVTT` signature after an optional BOM; the whole-file check accepts a
 * file a browser's WebVTT parser reads as captions and nothing else: UTF-8 without NUL, the
 * signature line, at least one cue with a well-formed timing line, cue text whose only markup is
 * WebVTT's own cue tags (`c`, `i`, `b`, `u`, `ruby`, `rt`, `v`, `lang` and timestamps), and no
 * `STYLE` block (CSS whose `url()` could fetch from elsewhere). REGION and NOTE blocks are kept.
 *
 * Every scan here is linear (hard rule 13): lines are cut with `indexOf`, each `<` is matched to
 * the first `>` after it on its line and the scan resumes past it, timestamps are read by a
 * fixed-width scanner. No regex runs over the upload. Worker-safe.
 */

/** A file that is not a caption file we accept, with what to fix (at most `MAX_PROBLEMS`). */
export type VttCheck = { ok: true; cues: number } | { ok: false; problems: string[] };

const MAX_PROBLEMS = 5;
/** WebVTT's cue tags (W3C WebVTT §4.2.2); anything else in `<…>` is refused. */
const CUE_TAGS = new Set(["c", "i", "b", "u", "ruby", "rt", "v", "lang"]);
/** Tags whose start tag carries an annotation after a space (`<v Ada>`, `<lang en>`). */
const ANNOTATED = new Set(["v", "lang"]);

const BOM = "﻿";
const isDigit = (c: string | undefined) => c !== undefined && c >= "0" && c <= "9";
const isBlankish = (c: string | undefined) => c === " " || c === "\t";

/** Whether text (after an optional BOM) starts with the `WEBVTT` signature line. */
export function isVttText(text: string): boolean {
  const t = text.startsWith(BOM) ? text.slice(1) : text;
  if (!t.startsWith("WEBVTT")) return false;
  const next = t[6];
  return next === undefined || next === " " || next === "\t" || next === "\n" || next === "\r";
}

/** `n` digits from `at`; the index after them, or -1. */
function digits(s: string, at: number, n: number): number {
  for (let i = 0; i < n; i++) if (!isDigit(s[at + i])) return -1;
  return at + n;
}

/**
 * A WebVTT timestamp at `at`: `[hh…:]mm:ss.ttt` (hours two or more digits, minutes and seconds
 * below 60). The index after it, or -1.
 */
export function readTimestamp(s: string, at: number): number {
  let i = at;
  const start = i;
  while (isDigit(s[i]) && i - start < 10) i++;
  const first = i - start;
  if (first < 2 || s[i] !== ":") return -1;
  let minutes = s.slice(start, i);
  i++;
  if (digits(s, i, 2) === -1) return -1;
  let seconds = s.slice(i, i + 2);
  i += 2;
  if (s[i] === ":") {
    // hh:mm:ss.ttt: the first group was the hours
    minutes = seconds;
    if (digits(s, i + 1, 2) === -1) return -1;
    seconds = s.slice(i + 1, i + 3);
    i += 3;
  } else if (first !== 2) return -1;
  if (Number(minutes) > 59 || Number(seconds) > 59 || s[i] !== ".") return -1;
  return digits(s, i + 1, 3);
}

/** `start --> end[ settings]`: whether the line is a well-formed cue timing line. */
function isTimingLine(line: string): boolean {
  let i = readTimestamp(line, 0);
  if (i === -1) return false;
  while (isBlankish(line[i])) i++;
  if (!line.startsWith("-->", i)) return false;
  i += 3;
  while (isBlankish(line[i])) i++;
  const end = readTimestamp(line, i);
  return end !== -1 && (end === line.length || isBlankish(line[end]));
}

/** Class names and annotations: no markup characters. */
const plain = (s: string) => s.indexOf("<") === -1 && s.indexOf("&") === -1;

/** The inside of one `<…>` in cue text: a cue tag, its end tag, or a timestamp. */
function isCueTag(inner: string): boolean {
  if (isDigit(inner[0])) return readTimestamp(inner, 0) === inner.length;
  const closing = inner[0] === "/";
  const body = closing ? inner.slice(1) : inner;
  let n = 0;
  while (n < body.length && body[n] !== "." && !isBlankish(body[n])) n++;
  const name = body.slice(0, n);
  if (!CUE_TAGS.has(name)) return false;
  const rest = body.slice(n);
  if (closing) return rest === "";
  if (!plain(rest)) return false;
  // `.class.names` then, for v and lang only, ` annotation`
  const space = Math.max(rest.indexOf(" "), rest.indexOf("\t"));
  return space === -1 || ANNOTATED.has(name);
}

/** The first problem with one line of cue or note text, or undefined. */
function markupProblem(line: string): string | undefined {
  let at = line.indexOf("<");
  while (at !== -1) {
    const close = line.indexOf(">", at + 1);
    if (close === -1) return "a < that starts no tag (write &lt; for a literal <)";
    const inner = line.slice(at + 1, close);
    if (!isCueTag(inner))
      return `the tag <${inner.slice(0, 40)}> (cue text may only use c, i, b, u, ruby, rt, v, lang and timestamps)`;
    at = line.indexOf("<", close + 1);
  }
  return undefined;
}

/** The text's lines, with CRLF and CR read as LF (both linear). */
function linesOf(text: string): string[] {
  return text.replaceAll("\r\n", "\n").replaceAll("\r", "\n").split("\n");
}

const startsBlock = (line: string, word: string) =>
  line.startsWith(word) && (line.length === word.length || isBlankish(line[word.length]));

/** Checks a whole decoded caption file (the caller has checked UTF-8 and NUL). */
export function checkVtt(text: string): VttCheck {
  const problems: string[] = [];
  const add = (n: number, what: string) => {
    if (problems.length < MAX_PROBLEMS) problems.push(`line ${n + 1}: ${what}`);
  };
  if (!isVttText(text)) return { ok: false, problems: ["line 1: it must start with WEBVTT"] };
  const lines = linesOf(text.startsWith(BOM) ? text.slice(1) : text);
  let i = 0;
  // The header: the signature line and any lines up to the first blank one; none is a timing.
  while (i < lines.length && lines[i] !== "") {
    if ((lines[i] as string).indexOf("-->") !== -1) add(i, "the header must end with a blank line");
    i++;
  }
  let cues = 0;
  while (i < lines.length) {
    while (i < lines.length && lines[i] === "") i++;
    if (i >= lines.length) break;
    const first = lines[i] as string;
    if (startsBlock(first, "STYLE")) add(i, "STYLE blocks are not accepted; remove the block");
    const note = startsBlock(first, "NOTE");
    const region = startsBlock(first, "REGION");
    // A cue: an optional identifier line, then the timing line.
    let timing = -1;
    if (!note && !region) {
      if (first.indexOf("-->") !== -1) timing = i;
      else if ((lines[i + 1] ?? "").indexOf("-->") !== -1) timing = i + 1;
      else if (!startsBlock(first, "STYLE")) add(i, "a block that is neither a cue nor a NOTE");
    }
    if (timing !== -1) {
      if (isTimingLine(lines[timing] as string)) cues++;
      else add(timing, "a cue timing must read 00:01.000 --> 00:04.000");
    }
    const style = startsBlock(first, "STYLE");
    let last = timing === -1 ? i : timing;
    for (let j = last + (timing === -1 ? 0 : 1); j < lines.length && lines[j] !== ""; j++) {
      const line = lines[j] as string;
      if (timing !== -1 && line.indexOf("-->") !== -1)
        add(j, "cue text cannot contain -->; leave a blank line between cues");
      const problem = region || style ? undefined : markupProblem(line);
      if (problem) add(j, problem);
      last = j;
    }
    i = last + 1;
  }
  if (cues === 0 && problems.length === 0) problems.push("the file has no cues");
  return problems.length ? { ok: false, problems } : { ok: true, cues };
}

const strict = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });

/** The whole-file check of an uploaded caption file: UTF-8, no NUL, then `checkVtt`. */
export function vttProblems(bytes: Uint8Array): string[] {
  if (bytes.includes(0)) return ["the file contains NUL characters"];
  let text: string;
  try {
    // `ignoreBOM: false` drops a leading BOM, which checkVtt accepts either way
    text = strict.decode(bytes);
  } catch {
    return ["caption files must be UTF-8 text"];
  }
  const check = checkVtt(text);
  return check.ok ? [] : check.problems;
}
