/**
 * The day an article shows (#1021): the instant's date in the site's time zone (`Site.timeZone`,
 * UTC when it has none), never in the zone of the machine that renders the page, so a static
 * build, `cloudhal dev` and a Worker write the same day. Worker-safe.
 */

/** One formatter per language and zone: a list asks for the same one for every card. */
const formats = new Map<string, Intl.DateTimeFormat>();
const MAX_FORMATS = 64;

const LONG = { year: "numeric", month: "long", day: "numeric" } as const;
const DIGITS = { year: "numeric", month: "2-digit", day: "2-digit" } as const;

function formatFor(
  locale: string,
  zone: string,
  style: typeof LONG | typeof DIGITS = LONG,
): Intl.DateTimeFormat {
  const key = `${locale} ${zone} ${style.month}`;
  const known = formats.get(key);
  if (known) return known;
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

/**
 * The same day as `YYYY-MM-DD`: what an entry card in a surface's data carries (#1022). Every
 * date format of a surface reads a day in UTC, on the server and in the browser, so the card and
 * the article agree. A value that is no date is returned as it is.
 */
export function entryDay(iso: string, timeZone?: string): string {
  const at = new Date(iso);
  if (iso.length <= 10 || Number.isNaN(at.getTime())) return iso;
  const part = new Map(
    formatFor("en-u-ca-gregory-nu-latn", timeZone ?? "UTC", DIGITS)
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return `${part.get("year")?.padStart(4, "0")}-${part.get("month")}-${part.get("day")}`;
}
