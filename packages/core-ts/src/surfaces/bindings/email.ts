/**
 * The surface `email` check (RFC-0053 §2, hard rule 13). It accepts exactly what
 * `/^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,63}$/` accepted, in one linear pass with the length
 * checked first. That regex's domain part was ambiguous on "." (`[^\s@]` matches a dot on both
 * sides of `\.`), so it backtracked on a long run of dots, and reader forms run it on posted text.
 * `surface-client.ts` carries the same scanner for the browser; a test keeps them equal.
 */

/** The longest value the old pattern could match: 64 + "@" + 255 + "." + 63. */
export const SURFACE_EMAIL_MAX = 384;

/**
 * One `@` after 1–64 characters; after it, a `.` with 1–255 characters before it and 2–63 after
 * it; no whitespace anywhere.
 */
export function isSurfaceEmail(value: string): boolean {
  if (value.length > SURFACE_EMAIL_MAX || /\s/.test(value)) return false;
  const at = value.indexOf("@");
  if (at < 1 || at > 64 || value.indexOf("@", at + 1) !== -1) return false;
  const domain = value.slice(at + 1);
  const last = Math.min(255, domain.length - 3);
  for (let p = Math.max(1, domain.length - 64); p <= last; p++) if (domain[p] === ".") return true;
  return false;
}
