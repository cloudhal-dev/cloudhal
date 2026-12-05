/**
 * RFC-0055 §7: an Avatar's initials, chosen on the server. Pure and Worker-safe; no pattern runs
 * over the name (only over one grapheme at a time).
 */

/** The first grapheme of `word` when it is a letter, upper-cased in `locale`. */
function firstLetter(word: string, locale: string): string {
  const first = new Intl.Segmenter(locale, { granularity: "grapheme" })
    .segment(word)
    [Symbol.iterator]()
    .next();
  const g = first.done ? "" : first.value.segment;
  return /\p{L}/u.test(g) ? g.toLocaleUpperCase(locale) : "";
}

/**
 * Initials: the first grapheme of the first and the last word, the words found by an `indexOf`
 * scan for spaces (no pattern over the name). "" when neither starts with a letter.
 */
export function initialsOf(name: string, locale: string): string {
  const words: string[] = [];
  let at = 0;
  const s = name.slice(0, 80);
  while (at < s.length) {
    const next = s.indexOf(" ", at);
    const end = next < 0 ? s.length : next;
    if (end > at) words.push(s.slice(at, end));
    at = end + 1;
  }
  const first = words[0] ? firstLetter(words[0], locale) : "";
  const last = words.length > 1 ? firstLetter(words[words.length - 1] as string, locale) : "";
  return `${first}${last}`;
}
