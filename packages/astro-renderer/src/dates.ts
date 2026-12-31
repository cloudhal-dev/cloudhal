/**
 * The day an article shows (#1021): the instant's date in the site's time zone (`Site.timeZone`,
 * UTC when it has none), never in the zone of the machine that renders the page, so a static
 * build, `cloudhal dev` and a Worker write the same day. Worker-safe.
 */

/** One formatter per language and zone: a list asks for the same one for every card. */
const formats = new Map<string, Intl.DateTimeFormat>();
const MAX_FORMATS = 64;

function formatFor(locale: string, zone: string): Intl.DateTimeFormat {
  const key = `${locale} ${zone}`;
  const known = formats.get(key);
  if (known) return known;
  const style = { year: "numeric", month: "long", day: "numeric" } as const;
  let made: Intl.DateTimeFormat;
  try {
    made = new Intl.DateTimeFormat(locale, { ...style, timeZone: zone });
  } catch {
    // A zone this runtime does not know: the site was saved under newer time-zone data.
    made = new Intl.DateTimeFormat(locale, { ...style, timeZone: "UTC" });
  }
  if (formats.size >= MAX_FORMATS) formats.clear();
  formats.set(key, made);
  return made;
}

/**
 * `November 25, 2026` for an instant (RFC 3339) in the site's zone. Templates read the zone from
 * `media.timeZone`. A value without a time (`2026-11-25`) is that day everywhere.
 */
export function formatEntryDate(iso: string, locale: string, timeZone?: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  return formatFor(locale, iso.length > 10 ? (timeZone ?? "UTC") : "UTC").format(at);
}
