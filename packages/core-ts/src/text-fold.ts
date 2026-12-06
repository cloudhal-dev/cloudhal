/**
 * Text folding for whole-word matching (RFC-0007 §6.4, moved here by RFC-0053 §1 so the reader
 * form checks in core-ts and `@cloudhal/comments`, which re-exports these, share one copy):
 * NFKC, case folding with the Turkish dotted and dotless i folded together (U+0130 `İ`, `I`,
 * U+0131 `ı`, and `i` + U+0307 → `i`), and invisible format characters removed, so "press" does
 * not match "WordPress", "İstanbul" matches "istanbul", and "fr" + U+200B + "ee" matches "free".
 * Every pattern here is a single character class with no quantified run (hard rule 13).
 * Worker-safe.
 */

/** NFKC, Turkish-aware lower-casing, invisible format characters removed. */
export function foldForMatch(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[\u0130I\u0131]/g, "i")
    .toLowerCase()
    .replace(/i\u0307/g, "i")
    .replace(/\p{Default_Ignorable_Code_Point}/gu, "");
}

/** `foldForMatch` with diacritics removed too (`ö` → `o`). */
export function foldLoose(text: string): string {
  return foldForMatch(text).normalize("NFD").replace(/\p{M}/gu, "").normalize("NFC");
}

const WORD = /[\p{L}\p{N}\p{M}]+/gu;

/** Whole words of a text, folded. */
export function wordTokens(text: string): string[] {
  return foldForMatch(text).match(WORD) ?? [];
}

/** A word list compiled once per settings value. */
export type CompiledWordList = readonly (readonly string[])[];

export function compileWordList(words: readonly string[]): CompiledWordList {
  return words.map((w) => wordTokens(w)).filter((t) => t.length > 0);
}

/** True when any entry's words occur in a row in `tokens`. */
export function matchesWordList(tokens: readonly string[], list: CompiledWordList): boolean {
  return matchedEntry(tokens, list) !== undefined;
}

/** The first entry whose words occur in a row in `tokens`, if any. */
export function matchedEntry(
  tokens: readonly string[],
  list: CompiledWordList,
): readonly string[] | undefined {
  for (const entry of list) {
    const first = entry[0];
    for (let i = 0; i + entry.length <= tokens.length; i++) {
      if (tokens[i] !== first) continue;
      let ok = true;
      for (let j = 1; j < entry.length; j++)
        if (tokens[i + j] !== entry[j]) {
          ok = false;
          break;
        }
      if (ok) return entry;
    }
  }
  return undefined;
}
