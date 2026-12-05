/**
 * RFC-0055 P5d: Timeline, Progress, Meter, Rating and Avatar on the server. Progress and Meter
 * carry their role and every ARIA value (clamped) in the HTML; Meter's regions are computed there;
 * Rating's words are plural-correct (ar, pl, ru); Avatar picks its photo or initials without an
 * `onerror`; a Timeline draws a bound entry list; none of them writes structured data.
 */
import type { SurfaceSection } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { initialsOf } from "../src/initials.ts";
import type { MediaContext } from "../src/media.ts";
import { renderSurface } from "../src/surfaces.ts";
import { GALLERY_MEDIA } from "./gallery/primitive-gallery.ts";

const one = (component: string, props: Record<string, unknown>, data?: Record<string, unknown>) =>
  ({
    id: "sec_display0001",
    kind: "surface",
    catalog: "blog@1",
    components: [{ id: "root", component, props }],
    ...(data ? { data } : {}),
  }) as SurfaceSection;

const draw = (
  component: string,
  props: Record<string, unknown>,
  o: { locale?: string; data?: Record<string, unknown>; media?: MediaContext } = {},
) =>
  renderSurface(one(component, props, o.data), {
    media: { ...GALLERY_MEDIA, ...o.media, locale: o.locale ?? "en" },
  });

/** The value of `name` on the first element carrying `data-slot="<slot>"`. */
function attrOf(html: string, slot: string, name: string): string | undefined {
  const at = html.indexOf(`data-slot="${slot}"`);
  if (at < 0) return undefined;
  const start = html.lastIndexOf("<", at);
  const tag = html.slice(start, html.indexOf(">", at));
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? m[1] : tag.includes(` ${name}`) ? "" : undefined;
}

describe("Progress and Meter (RFC-0055 §5)", () => {
  it("write role, range, the clamped value and its words in the server's HTML", () => {
    const html = draw("Progress", { label: "Course", value: 3, max: 5, showValue: true });
    expect(attrOf(html, "progress", "role")).toBe("progressbar");
    expect(attrOf(html, "progress", "aria-valuemin")).toBe("0");
    expect(attrOf(html, "progress", "aria-valuemax")).toBe("5");
    expect(attrOf(html, "progress", "aria-valuenow")).toBe("3");
    expect(attrOf(html, "progress", "aria-valuetext")).toBe("3 of 5");
    expect(attrOf(html, "progress", "aria-labelledby")).toBe(attrOf(html, "progress-label", "id"));
    expect(attrOf(html, "progress", "style")).toBe("--ch-progress-fraction:0.6");
    const over = draw("Progress", { label: "Goal", value: 150, valueText: "Funded!" });
    expect(attrOf(over, "progress", "aria-valuenow")).toBe("100");
    expect(attrOf(over, "progress", "aria-valuetext")).toBe("Funded!");
    expect(attrOf(over, "progress", "data-complete")).toBe("");
    // the page's language: German digits and its "of"
    const de = draw(
      "Progress",
      { label: "Kurs", value: 1500, max: 2000, format: "percent" },
      { locale: "de" },
    );
    expect(attrOf(de, "progress", "aria-valuetext")).toBe("75\u00a0%");
    expect(draw("Progress", { label: "Kurs", value: 3, max: 5 }, { locale: "de" })).toContain(
      'aria-valuetext="3 von 5"',
    );
  });

  it("mark Meter's regions on the server like an HTML meter", () => {
    const meter = (value: number) =>
      draw("Meter", { label: "Battery", value, max: 100, low: 20, high: 80, optimum: 90 });
    const low = meter(10);
    expect(attrOf(low, "meter", "role")).toBe("meter");
    expect(attrOf(low, "meter", "data-low")).toBe("");
    expect(attrOf(low, "meter", "data-optimum")).toBeUndefined();
    expect(attrOf(meter(50), "meter", "data-low")).toBeUndefined();
    const high = meter(95);
    expect(attrOf(high, "meter", "data-high")).toBe("");
    expect(attrOf(high, "meter", "data-optimum")).toBe("");
    expect(attrOf(meter(500), "meter", "aria-valuenow")).toBe("100");
    const ranged = draw("Meter", { label: "Temp", value: 15, min: 10, max: 30, unit: "°C" });
    expect(attrOf(ranged, "meter", "aria-valuetext")).toBe("15 °C");
    expect(attrOf(ranged, "meter", "style")).toBe("--ch-meter-fraction:0.25");
  });
});

describe("Rating (RFC-0055 §6)", () => {
  it("draws half stars, an accessible name and a count outside the image", () => {
    const html = draw("Rating", { value: 3.7, count: 1, showValue: true });
    expect(attrOf(html, "rating-stars", "role")).toBe("img");
    expect(attrOf(html, "rating-stars", "aria-label")).toBe("Rated 3.5 out of 5");
    expect([...html.matchAll(/data-fill="(\w+)"/g)].map((m) => m[1])).toEqual([
      "full",
      "full",
      "full",
      "half",
      "empty",
    ]);
    expect(html).toContain('<span data-slot="rating-count">1 review</span>');
    // the count is not inside the role=img
    expect(html.indexOf('data-slot="rating-count"')).toBeGreaterThan(html.lastIndexOf("data-fill"));
  });

  it("is plural-correct in ar, pl and ru", () => {
    const count = (locale: string, n: number) =>
      /data-slot="rating-count">([^<]*)</.exec(
        draw("Rating", { value: 4, count: n }, { locale }),
      )?.[1];
    expect([0, 1, 2, 3, 11, 100].map((n) => count("ar", n))).toEqual([
      "لا مراجعات",
      "مراجعة واحدة",
      "مراجعتان",
      "3 مراجعات",
      "11 مراجعة",
      "100 مراجعة",
    ]);
    expect([1, 2, 5, 22].map((n) => count("pl", n))).toEqual([
      "1 opinia",
      "2 opinie",
      "5 opinii",
      "22 opinie",
    ]);
    expect([1, 3, 5, 21].map((n) => count("ru", n))).toEqual([
      "1 отзыв",
      "3 отзыва",
      "5 отзывов",
      "21 отзыв",
    ]);
    const label = (locale: string, value: number) =>
      attrOf(draw("Rating", { value }, { locale }), "rating-stars", "aria-label");
    expect(label("ru", 4.5)).toBe("Оценка 4,5 из 5");
    expect(label("pl", 2)).toBe("Ocena 2 na 5");
  });
});

describe("Avatar (RFC-0055 §7)", () => {
  it("chooses initials on the server, never by onerror", () => {
    expect(initialsOf("ada lovelace", "en")).toBe("AL");
    expect(initialsOf("Ada  Augusta King Lovelace", "en")).toBe("AL");
    expect(initialsOf("Émile", "fr")).toBe("É");
    expect(initialsOf("ılgaz", "tr")).toBe("I");
    expect(initialsOf("👩‍🚀 42", "en")).toBe("");
    const missed: string[] = [];
    const html = draw(
      "Avatar",
      { name: "Grace Hopper", asset: "asset:ast_missing01" },
      { media: { onMiss: (id) => missed.push(id) } },
    );
    expect(html).toContain(
      '<span data-slot="avatar-fallback" data-fallback="initials" role="img" aria-label="Grace Hopper">GH</span>',
    );
    expect(missed).toEqual(["ast_missing01"]);
    const icon = draw("Avatar", { name: "42" });
    expect(attrOf(icon, "avatar-fallback", "data-fallback")).toBe("icon");
    expect(icon).toContain("<svg");
    const photo = draw("Avatar", { name: "Ada", asset: "asset:ast_example01" });
    expect(attrOf(photo, "avatar-image", "alt")).toBe("Ada");
    const named = draw("Avatar", { name: "Ada", asset: "asset:ast_example01", showName: true });
    expect(attrOf(named, "avatar-image", "alt")).toBe("");
    for (const h of [html, icon, photo, named]) expect(h).not.toMatch(/onerror|<script/);
  });
});

describe("Timeline (RFC-0055 §4)", () => {
  it("formats dates by their precision or dateStyle, in UTC and the page's language", () => {
    const items = [
      { date: "2024", title: "A" },
      { date: "2024-05", title: "B", href: "/b" },
      { date: "2024-05-17", title: "C" },
    ];
    const html = draw("Timeline", { items });
    expect(
      [...html.matchAll(/<time[^>]*datetime="([^"]*)">([^<]*)</g)].map((m) => [m[1], m[2]]),
    ).toEqual([
      ["2024", "2024"],
      ["2024-05", "May 2024"],
      ["2024-05-17", "May 17, 2024"],
    ]);
    expect(html).toContain('<p data-slot="timeline-title"><a href="/b">B</a></p>');
    const years = draw("Timeline", { items, dateStyle: "year", level: 2 }, { locale: "de" });
    expect([...years.matchAll(/<time[^>]*>([^<]*)</g)].map((m) => m[1])).toEqual([
      "2024",
      "2024",
      "2024",
    ]);
    expect(years).toContain('<h2 data-slot="timeline-title">A</h2>');
  });

  it("draws a bound list, an entry's published date and summary filling in", () => {
    const html = draw(
      "Timeline",
      { items: { path: "/news" } },
      {
        data: {
          news: [
            {
              title: "Launch",
              published: "2025-01-02T09:00:00Z",
              summary: "It *ships*.",
              href: "/posts/launch",
            },
          ],
        },
      },
    );
    expect(html).toContain('datetime="2025-01-02"');
    expect(html).toContain('<a href="/posts/launch">Launch</a>');
    expect(html).toContain("<em>ships</em>");
  });
});

describe("no structured data (invariant 7)", () => {
  it("Rating, Progress and Meter never write JSON-LD", () => {
    for (const html of [
      draw("Rating", { value: 4, count: 10 }),
      draw("Progress", { label: "x", value: 1 }),
      draw("Meter", { label: "x", value: 1, max: 2 }),
    ])
      expect(html).not.toMatch(/ld\+json|AggregateRating|itemprop/);
  });
});
