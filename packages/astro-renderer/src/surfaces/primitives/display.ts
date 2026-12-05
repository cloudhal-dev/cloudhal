/**
 * Display primitives (RFC-0055 §4–§7, catalog 1.2): Timeline, Progress, Meter, Rating, Avatar.
 * Everything is decided on the server: dates and numbers in the page's language, the ARIA values,
 * Meter's regions, Rating's fill and Avatar's initials (never an `onerror` swap). None of them
 * writes structured data. Pure and Worker-safe.
 */
import { renderIcon } from "@cloudhal/core-ts/icons";
import { initialsOf } from "../../initials.ts";
import { escapeHtml, renderMarkdown, safeHref } from "../../markdown.ts";
import { imageAttributes, imgHtml, type MediaContext } from "../../media.ts";
import { previewOptions } from "../../preview-media.ts";
import { defineRenderer, type RenderContext, specOf } from "../define.ts";
import { attr, iconOf, str } from "../markup.ts";

const num = (v: unknown): number | undefined => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : undefined;
};
const isRow = (r: unknown): r is Record<string, unknown> =>
  typeof r === "object" && r !== null && !Array.isArray(r);
const localeOf = (media: MediaContext | undefined) => media?.locale ?? "en";

// ── Timeline ────────────────────────────────────────────────────────────────────────────────────

/** `2024`, `2024-05`, `2024-05-17` or an ISO time's date: the part a `datetime` keeps, and its precision. */
function readDate(v: unknown): { iso: string; precision: "year" | "month" | "day" } | undefined {
  const s = str(v).slice(0, 10);
  if (!/^\d{4}(-\d{2}(-\d{2})?)?$/.test(s)) return undefined;
  const precision = s.length === 4 ? "year" : s.length === 7 ? "month" : "day";
  return Number.isNaN(Date.parse(precision === "year" ? `${s}-01-01` : s))
    ? undefined
    : { iso: s, precision };
}

const DATE_STYLES = {
  year: { year: "numeric" },
  month: { year: "numeric", month: "long" },
  day: { dateStyle: "medium" },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;

function dateText(iso: string, style: keyof typeof DATE_STYLES, locale: string): string {
  const at = iso.length === 4 ? `${iso}-01-01` : iso.length === 7 ? `${iso}-01` : iso;
  try {
    return new Intl.DateTimeFormat(locale, { ...DATE_STYLES[style], timeZone: "UTC" }).format(
      new Date(`${at}T00:00:00Z`),
    );
  } catch {
    return iso;
  }
}

const TONES = ["neutral", "brand", "accent", "success", "warning"];
const STYLES = ["year", "month", "day"];

export const timelineHtml = defineRenderer(specOf("Timeline"), (node, ctx) => {
  const p = node.props;
  const locale = localeOf(ctx.media);
  const level = [2, 3, 4].includes(Number(p.level)) ? Number(p.level) : undefined;
  const style = STYLES.includes(str(p.dateStyle))
    ? (str(p.dateStyle) as keyof typeof DATE_STYLES)
    : undefined;
  // A written list, or a bound entry list or data list: an entry's `published` and `summary` fill in.
  const items = (Array.isArray(p.items) ? p.items : []).filter(isRow).slice(0, 24);
  const li = items.map((it) => {
    const date = readDate(it.date ?? it.published);
    const title = str(it.title);
    const text = str(it.text ?? it.summary).slice(0, 600);
    const href = it.href === undefined ? "" : safeHref(str(it.href));
    const icon = str(it.icon);
    const titleInner = href
      ? `<a href="${escapeHtml(href)}">${escapeHtml(title)}</a>`
      : escapeHtml(title);
    const tag = level ? `h${level}` : "p";
    return [
      `<li${ctx.part("item", attr("tone", it.tone, TONES))}>`,
      `<span${ctx.part("marker", ' aria-hidden="true"')}>${icon ? iconOf(icon, ctx.media) : ""}</span>`,
      date
        ? `<time${ctx.part("time", ` datetime="${date.iso}"`)}>${escapeHtml(dateText(date.iso, style ?? date.precision, locale))}</time>`
        : "",
      `<${tag}${ctx.part("title")}>${titleInner}</${tag}>`,
      text ? `<div${ctx.part("body")}>${renderMarkdown(text, ctx.media)}</div>` : "",
      "</li>",
    ].join("");
  });
  return `<ol${ctx.part("root")}>${li.join("")}</ol>`;
});

// ── Progress and Meter ──────────────────────────────────────────────────────────────────────────

/** A value's words in `locale`: a share (`62 %`), a number with its unit, or "3 of 5". */
function valueWords(
  ctx: RenderContext<unknown>,
  r: { value: number; min: number; max: number },
  p: Readonly<Record<string, unknown>>,
): string {
  const locale = localeOf(ctx.media);
  const n = (x: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(x);
  if (p.format === "percent")
    return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(
      (r.value - r.min) / (r.max - r.min),
    );
  const unit = str(p.unit).slice(0, 20);
  return unit ? `${n(r.value)} ${unit}` : ctx.t("valueOf", { value: n(r.value), max: n(r.max) });
}

/** The shared markup of Progress and Meter around their root's extra attributes. */
function measureHtml(
  ctx: RenderContext<unknown>,
  p: Readonly<Record<string, unknown>>,
  r: { value: number; min: number; max: number; fraction: string; extra: string },
): string {
  const words = valueWords(ctx, r, p);
  // `ctx.t` escaped the "of" form already; the others are escaped here.
  const shown = p.format === "percent" || str(p.unit) ? escapeHtml(words) : words;
  const valueText = str(p.valueText).slice(0, 80);
  const label = `${ctx.id}-label`;
  return [
    `<div${ctx.part(
      "root",
      ` aria-labelledby="${label}" aria-valuemin="${r.min}" aria-valuemax="${r.max}" aria-valuenow="${r.value}" aria-valuetext="${valueText ? escapeHtml(valueText) : shown}" style="${r.fraction}"${r.extra}`,
    )}>`,
    `<span${ctx.part("label", ` id="${label}"`)}>${escapeHtml(str(p.label))}</span>`,
    p.showValue === true ? `<span${ctx.part("value", ' aria-hidden="true"')}>${shown}</span>` : "",
    `<span${ctx.part("track")}><span${ctx.part("indicator")}></span></span>`,
    "</div>",
  ].join("");
}

const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max);
const fraction = (v: number, min: number, max: number) =>
  String(Math.round(((v - min) / (max - min)) * 1000) / 1000);

export const progressHtml = defineRenderer(specOf("Progress"), ({ props: p }, ctx) => {
  const rawMax = num(p.max);
  const max = rawMax !== undefined && rawMax > 0 ? rawMax : 100;
  const value = clamp(num(p.value) ?? 0, 0, max);
  const tone = attr("tone", p.tone, ["brand", "accent", "neutral", "success"]);
  return measureHtml(ctx, p, {
    value,
    min: 0,
    max,
    fraction: `--ch-progress-fraction:${fraction(value, 0, max)}`,
    extra: `${tone}${value >= max ? " data-complete" : ""}`,
  });
});

/** Meter's region like the HTML `<meter>`'s: below `low`, above `high`, or between. */
function region(v: number, low: number | undefined, high: number | undefined): string {
  if (low !== undefined && v < low) return "low";
  if (high !== undefined && v > high) return "high";
  return "middle";
}

export const meterHtml = defineRenderer(specOf("Meter"), ({ props: p }, ctx) => {
  const min = num(p.min) ?? 0;
  const rawMax = num(p.max);
  const max = rawMax !== undefined && rawMax > min ? rawMax : min + 100;
  const value = clamp(num(p.value) ?? min, min, max);
  const low = num(p.low);
  const high = num(p.high);
  const optimum = num(p.optimum);
  const at = region(value, low, high);
  const states = [
    at === "low" ? " data-low" : "",
    at === "high" ? " data-high" : "",
    optimum !== undefined && region(optimum, low, high) === at ? " data-optimum" : "",
  ].join("");
  return measureHtml(ctx, p, {
    value,
    min,
    max,
    fraction: `--ch-meter-fraction:${fraction(value, min, max)}`,
    extra: states,
  });
});

// ── Rating ──────────────────────────────────────────────────────────────────────────────────────

const star = (weight: string, media: MediaContext | undefined) =>
  renderIcon("star", { weight, set: media?.icons?.set });

export const ratingHtml = defineRenderer(specOf("Rating"), ({ props: p }, ctx) => {
  const locale = localeOf(ctx.media);
  const max =
    Number.isInteger(p.max) && Number(p.max) >= 3 && Number(p.max) <= 10 ? Number(p.max) : 5;
  // Drawn to the nearest half, within 0…max.
  const value = clamp(Math.round((num(p.value) ?? 0) * 2) / 2, 0, max);
  const one = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const stars = Array.from({ length: max }, (_, i) => {
    const fill = value >= i + 1 ? "full" : value >= i + 0.5 ? "half" : "empty";
    const inner =
      fill === "half"
        ? `${star("regular", ctx.media)}${star("fill", ctx.media)}`
        : star(fill === "full" ? "fill" : "regular", ctx.media);
    return `<span${ctx.part("star", ` data-fill="${fill}"`)}>${inner}</span>`;
  }).join("");
  const label = ctx.plural("ratingLabel", value, { max: String(max) });
  const count = num(p.count);
  const caption = str(p.label).slice(0, 80);
  return [
    `<span${ctx.part("root", `${attr("size", p.size, ["s", "m", "l"])} style="--ch-rating-fraction:${fraction(value, 0, max)}"`)}>`,
    `<span${ctx.part("stars", ` aria-label="${label}"`)}>${stars}</span>`,
    p.showValue === true
      ? `<span${ctx.part("value", ' aria-hidden="true"')}>${one.format(value)}</span>`
      : "",
    count !== undefined && count >= 0
      ? `<span${ctx.part("count")}>${ctx.plural("ratingCount", Math.floor(count))}</span>`
      : "",
    caption ? `<span${ctx.part("label")}>${escapeHtml(caption)}</span>` : "",
    "</span>",
  ].join("");
});

// ── Avatar ──────────────────────────────────────────────────────────────────────────────────────

const SIZE_PX = { s: 32, m: 48, l: 64, xl: 96 } as const;

export const avatarHtml = defineRenderer(specOf("Avatar"), ({ props: p }, ctx) => {
  const { media } = ctx;
  const locale = localeOf(media);
  const name = str(p.name).slice(0, 80);
  const showName = p.showName === true;
  const size = (["s", "m", "l", "xl"] as const).find((s) => s === p.size) ?? "m";
  const m = /^asset:([a-z]+_[A-Za-z0-9]{6,32})$/.exec(str(p.asset));
  const asset = m ? media?.assets?.get(m[1] as string) : undefined;
  if (m && !asset) media?.onMiss?.(m[1] as string);
  let picture: string;
  if (asset?.image) {
    const defaultLocale = media?.defaultLocale ?? locale;
    const attrs = imageAttributes(
      asset,
      { alt: showName ? "" : name },
      {
        locale,
        defaultLocale,
        transform: media?.transform ?? "none",
        ...(media?.budget ? { budget: media.budget } : {}),
        sizes: `${SIZE_PX[size]}px`,
        fit: "cover",
        ...previewOptions(media),
      },
    );
    picture = imgHtml({ ...attrs, alt: showName ? "" : name }, ctx.part("image"));
  } else {
    const initials = initialsOf(name, locale);
    const named = showName ? ' aria-hidden="true"' : ` role="img" aria-label="${escapeHtml(name)}"`;
    picture = `<span${ctx.part("fallback", ` data-fallback="${initials ? "initials" : "icon"}"${named}`)}>${
      initials ? escapeHtml(initials) : iconOf("user", media)
    }</span>`;
  }
  const detail = str(p.detail).slice(0, 80);
  return [
    `<span${ctx.part("root", ` data-size="${size}"${attr("shape", p.shape, ["circle", "rounded"])}`)}>`,
    picture,
    showName ? `<span${ctx.part("name")}>${escapeHtml(name)}</span>` : "",
    showName && detail ? `<span${ctx.part("detail")}>${escapeHtml(detail)}</span>` : "",
    "</span>",
  ].join("");
});
