/**
 * Display primitives (RFC-0055 §4–§7, catalog 1.2): Timeline, Progress, Meter, Rating and Avatar.
 * Complete on the server with scripts off: dates, numbers and the ARIA values are written there,
 * and none of them emits structured data (invariant 7). No `ch-` classes: they style through
 * `data-slot` (#413 §4.1). The range rules across props are `checks/display.ts`'s.
 */

import { href, icon, label, schema } from "../props.ts";
import { definePrimitive } from "../spec.ts";

/** `2024`, `2024-05` or `2024-05-17`: an anchored, bounded catalog pattern, never the agent's. */
export const TIMELINE_DATE = "^[0-9]{4}(-[0-9]{2}(-[0-9]{2})?)?$";

const FORMAT = {
  type: "string" as const,
  enum: ["number", "percent"],
  description: {
    en: "number (the default) shows the value as written, with `unit`; percent shows its share of the range (62 %).",
    tr: "number (varsayılan) değeri yazıldığı gibi `unit` ile gösterir; percent aralıktaki payını gösterir (%62).",
  },
};
const UNIT = {
  type: "string" as const,
  maxLength: 20,
  description: {
    en: "A short unit after the value, such as kg or €; number format only.",
    tr: "Değerin ardından kısa bir birim, ör. kg ya da €; yalnızca number biçiminde.",
  },
};
const VALUE_TEXT = {
  type: "string" as const,
  maxLength: 80,
  description: {
    en: "What a screen reader says instead of the number, such as 3 of 5 lessons done; may be bound.",
    tr: "Ekran okuyucunun sayı yerine söylediği metin, ör. 5 dersten 3'ü bitti; bağlanabilir.",
  },
};
const SHOW_VALUE = {
  type: "boolean" as const,
  description: {
    en: "Shows the value as text beside the label.",
    tr: "Değeri etiketin yanında metin olarak gösterir.",
  },
};
const measured = (what: { en: string; tr: string }) => ({
  ...label(80),
  description: {
    en: `The visible name of ${what.en}; screen readers read it too.`,
    tr: `${what.tr} görünen adı; ekran okuyucular da okur.`,
  },
});

export const TIMELINE = definePrimitive({
  name: "Timeline",
  title: { en: "Timeline", tr: "Zaman çizelgesi" },
  description: {
    en: "Events in time order down a rail: a date, a title, an optional short text and link. `items` is a written list or a binding to an entry list (`$source`) or a data list; an entry's published date and summary fill in for date and text.",
    tr: "Bir ray boyunca zaman sırasıyla olaylar: tarih, başlık, isteğe bağlı kısa metin ve bağlantı. `items` yazılmış bir liste ya da bir yazı listesine (`$source`) veya veri listesine bağlamadır; bir yazının yayın tarihi ve özeti date ile text yerine geçer.",
  },
  category: "content",
  props: schema(
    {
      items: {
        type: "array",
        minItems: 1,
        maxItems: 24,
        description: {
          en: "1–24 events in the order to show them, or a binding ({path}) to an entry list or a data list.",
          tr: "Gösterilecek sırayla 1–24 olay ya da bir yazı listesine veya veri listesine bağlama ({path}).",
        },
        items: {
          type: "object",
          additionalProperties: false,
          required: ["title"],
          properties: {
            date: { type: "string", pattern: TIMELINE_DATE, maxLength: 10 },
            title: { type: "string", minLength: 1, maxLength: 120 },
            text: { type: "string", format: "markdown", maxLength: 600 },
            href,
            icon,
            tone: { type: "string", enum: ["neutral", "brand", "accent", "success", "warning"] },
          },
        },
      },
      dateStyle: {
        type: "string",
        enum: ["year", "month", "day"],
        description: {
          en: "How much of each date shows: year, month or day; left out, each date shows what it has (2024, 2024-05, 2024-05-17).",
          tr: "Her tarihin ne kadarı görünür: year, month ya da day; verilmezse her tarih kendinde olanı gösterir.",
        },
      },
      level: {
        type: "integer",
        minimum: 2,
        maximum: 4,
        description: {
          en: "Makes each title a heading of this level (2–4); left out, titles are plain text.",
          tr: "Her başlığı bu düzeyde bir başlık yapar (2–4); verilmezse başlıklar düz metindir.",
        },
      },
    },
    ["items"],
  ),
  children: "none",
  example: {
    props: {
      items: [
        { date: "2019", title: "Founded in a garage" },
        { date: "2022-03", title: "First shop opens", tone: "brand" },
        {
          date: "2025-06-01",
          title: "Ships to every country",
          text: "Orders now reach 40 countries.",
        },
      ],
      level: 3,
    },
  },
  since: "1.2",
  stability: "experimental",
  intent: {
    job: "show",
    needs: ["list dated events in order: history, changelog", "show milestones"],
    not: "steps of a process → List with ordered; a story told while scrolling → Scrolly",
    suggestFor: ["Changelog", "History", "Milestones"],
    cues: ["timeline", "history", "milestones", "changelog", "roadmap", "our story"],
  },
  docs: {
    summary: "Dated events down a rail, newest or oldest first as written; static.",
    tier: "extended",
    topics: ["bindings"],
    dont: [
      "Don't invent dates; use the ones the person gave",
      "Don't use it for numbered instructions → List",
    ],
    a11y: "An ordered list; each date is a time element with a machine-readable datetime, the marker is hidden from screen readers, and titles become headings only with level.",
    noJs: "Complete: dates are formatted on the server in the page's language (UTC); a bound list is resolved there and not redrawn.",
  },
  slot: "timeline",
  parts: {
    root: { tag: "ol" },
    item: { tag: "li" },
    marker: { tag: "span" },
    time: { tag: "time" },
    title: { tag: "p" },
    body: { tag: "div" },
  },
});

export const PROGRESS = definePrimitive({
  name: "Progress",
  title: { en: "Progress", tr: "İlerleme" },
  description: {
    en: "How far something is toward completion, as a bar: a fundraising goal, a course, a build. `value` out of `max` (100 when left out); the value is clamped into range.",
    tr: "Bir şeyin tamamlanmaya ne kadar yaklaştığını çubukla gösterir: bağış hedefi, kurs, yapım. `max` üzerinden `value` (verilmezse 100); değer aralığa sıkıştırılır.",
  },
  category: "content",
  props: schema(
    {
      label: measured({ en: "what is progressing", tr: "İlerleyen şeyin" }),
      value: {
        type: "number",
        description: {
          en: "How far it is, between 0 and max; may be bound ({path}).",
          tr: "Ne kadar ilerlediği, 0 ile max arasında; bağlanabilir ({path}).",
        },
      },
      max: {
        type: "number",
        minimum: 0,
        description: {
          en: "The value at completion, above 0; 100 when left out.",
          tr: "Tamamlandığındaki değer, 0'dan büyük; verilmezse 100.",
        },
      },
      format: FORMAT,
      unit: UNIT,
      valueText: VALUE_TEXT,
      showValue: SHOW_VALUE,
      tone: {
        type: "string",
        enum: ["brand", "accent", "neutral", "success"],
        description: {
          en: "The bar's color role; brand when left out.",
          tr: "Çubuğun renk rolü; verilmezse brand.",
        },
      },
    },
    ["label", "value"],
  ),
  children: "none",
  example: {
    props: {
      label: "Raised toward the new roof",
      value: 6200,
      max: 10000,
      unit: "€",
      showValue: true,
    },
  },
  since: "1.2",
  stability: "experimental",
  intent: {
    job: "show",
    needs: ["show how far something is toward a goal"],
    not: "how far the reader has scrolled → ScrollProgress; a score in a range → Meter",
    suggestFor: ["ProgressBar", "Goal"],
    cues: ["progress", "goal", "raised", "completed", "percent done"],
  },
  docs: {
    summary: "A labelled bar for progress toward completion, its value in the server's HTML.",
    tier: "extended",
    dont: [
      "Don't invent progress figures; use numbers the person gave",
      "Don't use it for a score → Meter",
    ],
    a11y: "role=progressbar named by its label, with aria-valuemin, aria-valuemax, the clamped aria-valuenow and an aria-valuetext (valueText, else the formatted value).",
    noJs: "Complete: the bar's length and every ARIA value are written on the server.",
  },
  slot: "progress",
  strings: ["valueOf"],
  parts: {
    root: { tag: "div", role: "progressbar" },
    label: { tag: "span" },
    track: { tag: "span" },
    indicator: { tag: "span" },
    value: { tag: "span" },
  },
});

export const METER = definePrimitive({
  name: "Meter",
  title: { en: "Meter", tr: "Ölçer" },
  description: {
    en: "A measurement within a known range, as a bar: a score, a capacity, a poll's share. `low`, `high` and `optimum` mark its regions the way an HTML meter does.",
    tr: "Bilinen bir aralıktaki ölçümü çubukla gösterir: puan, doluluk, anket payı. `low`, `high` ve `optimum` HTML meter gibi bölgelerini işaretler.",
  },
  category: "content",
  props: schema(
    {
      label: measured({ en: "what is measured", tr: "Ölçülen şeyin" }),
      value: {
        type: "number",
        description: {
          en: "The measurement, between min and max; may be bound ({path}).",
          tr: "Ölçüm, min ile max arasında; bağlanabilir ({path}).",
        },
      },
      min: {
        type: "number",
        description: {
          en: "The range's lower end; 0 when left out.",
          tr: "Aralığın alt ucu; verilmezse 0.",
        },
      },
      max: {
        type: "number",
        description: {
          en: "The range's upper end, above min.",
          tr: "Aralığın üst ucu, min'den büyük.",
        },
      },
      low: {
        type: "number",
        description: {
          en: "Values at or below it are low.",
          tr: "Bu değer ve altı düşük sayılır.",
        },
      },
      high: {
        type: "number",
        description: {
          en: "Values at or above it are high.",
          tr: "Bu değer ve üstü yüksek sayılır.",
        },
      },
      optimum: {
        type: "number",
        description: {
          en: "The best value; the region it falls in counts as good.",
          tr: "En iyi değer; düştüğü bölge iyi sayılır.",
        },
      },
      format: FORMAT,
      unit: UNIT,
      valueText: VALUE_TEXT,
      showValue: SHOW_VALUE,
    },
    ["label", "value", "max"],
  ),
  children: "none",
  example: {
    props: {
      label: "Battery",
      value: 72,
      max: 100,
      low: 20,
      high: 80,
      optimum: 90,
      format: "percent",
      showValue: true,
    },
  },
  since: "1.2",
  stability: "experimental",
  intent: {
    job: "show",
    needs: ["show a measurement within a known range"],
    not: "completion toward a goal → Progress; a star score → Rating; one headline number → Stat",
    suggestFor: ["Gauge", "Level"],
    cues: ["meter", "gauge", "capacity", "level", "score out of", "share"],
  },
  docs: {
    summary:
      "A labelled bar for a value in a range, its low, high and optimum regions marked on the server.",
    tier: "extended",
    dont: [
      "Don't invent measurements; use numbers the person gave",
      "Don't use it for completion → Progress",
    ],
    a11y: "role=meter named by its label, with aria-valuemin, aria-valuemax, the clamped aria-valuenow and an aria-valuetext (valueText, else the formatted value).",
    noJs: "Complete: the bar, its region and every ARIA value are written on the server.",
  },
  slot: "meter",
  strings: ["valueOf"],
  parts: {
    root: { tag: "div", role: "meter" },
    label: { tag: "span" },
    track: { tag: "span" },
    indicator: { tag: "span" },
    value: { tag: "span" },
  },
});

export const RATING = definePrimitive({
  name: "Rating",
  title: { en: "Rating", tr: "Puan" },
  description: {
    en: "A star score a source gives, shown to the nearest half star: `value` out of `max` (5 when left out), with an optional review count and caption. Display only; readers can't change it.",
    tr: "Bir kaynağın verdiği yıldız puanı, en yakın yarım yıldıza yuvarlanır: `max` üzerinden `value` (verilmezse 5), isteğe bağlı yorum sayısı ve açıklama. Yalnızca gösterim; okur değiştiremez.",
  },
  category: "content",
  props: schema(
    {
      value: {
        type: "number",
        minimum: 0,
        maximum: 10,
        description: {
          en: "The score, 0 to max; drawn to the nearest half star.",
          tr: "Puan, 0 ile max arası; en yakın yarım yıldıza çizilir.",
        },
      },
      max: {
        type: "integer",
        minimum: 3,
        maximum: 10,
        description: {
          en: "How many stars (3–10); 5 when left out.",
          tr: "Kaç yıldız (3–10); verilmezse 5.",
        },
      },
      count: {
        type: "integer",
        minimum: 0,
        description: {
          en: "How many reviews the score comes from, shown after the stars.",
          tr: "Puanın kaç yorumdan geldiği; yıldızların ardından görünür.",
        },
      },
      label: {
        type: "string",
        maxLength: 80,
        description: {
          en: "A visible caption, such as Average from verified buyers.",
          tr: "Görünen bir açıklama, ör. Doğrulanmış alıcıların ortalaması.",
        },
      },
      showValue: {
        type: "boolean",
        description: {
          en: "Shows the number beside the stars (4.5).",
          tr: "Sayıyı yıldızların yanında gösterir (4,5).",
        },
      },
      size: {
        type: "string",
        enum: ["s", "m", "l"],
        description: {
          en: "The stars' size; m when left out.",
          tr: "Yıldızların boyu; verilmezse m.",
        },
      },
    },
    ["value"],
  ),
  children: "none",
  example: {
    props: { value: 4.5, count: 128, showValue: true, label: "Average from verified buyers" },
  },
  since: "1.2",
  stability: "experimental",
  intent: {
    job: "show",
    needs: ["show a star score a source gives"],
    not: "asking readers for a score → a form (RFC-0053); a measurement in a range → Meter",
    suggestFor: ["Stars", "StarRating", "Score"],
    cues: ["rating", "stars", "reviews", "rated", "out of 5"],
  },
  docs: {
    summary: "A read-only star score with an optional review count; never structured data.",
    tier: "extended",
    dont: [
      "Don't invent ratings or review counts; use numbers the person gave",
      "Don't use it to collect ratings from readers",
    ],
    a11y: 'The stars are one image named "Rated 4.5 out of 5" in the page\'s language (plural-correct); the stars inside are hidden, and the review count is ordinary text.',
    noJs: "Complete: the stars, their fill and the label are written on the server.",
  },
  slot: "rating",
  strings: ["ratingLabel", "ratingCount"],
  parts: {
    root: { tag: "span" },
    stars: { tag: "span", role: "img" },
    star: { tag: "span" },
    value: { tag: "span" },
    count: { tag: "span" },
    label: { tag: "span" },
  },
});

export const AVATAR = definePrimitive({
  name: "Avatar",
  title: { en: "Avatar", tr: "Avatar" },
  description: {
    en: "A person's photo or initials, optionally with their name and role beside it. With no usable image it draws initials from the name (chosen on the server).",
    tr: "Bir kişinin fotoğrafı ya da baş harfleri; isteğe bağlı olarak adı ve rolü yanında. Kullanılabilir görsel yoksa addan baş harfleri çizer (sunucuda seçilir).",
  },
  category: "content",
  props: schema(
    {
      name: {
        ...label(80),
        description: {
          en: "The person's name: the picture's text alternative, the initials' source and, with showName, the visible name.",
          tr: "Kişinin adı: görselin metin karşılığı, baş harflerin kaynağı ve showName ile görünen ad.",
        },
      },
      asset: {
        type: "string",
        format: "asset",
        description: {
          en: "A photo from the media library (asset:<id>); cropped square around its focal point.",
          tr: "Medya kitaplığından bir fotoğraf (asset:<id>); odak noktası çevresinde kare kırpılır.",
        },
      },
      size: {
        type: "string",
        enum: ["s", "m", "l", "xl"],
        description: {
          en: "The picture's size; m when left out.",
          tr: "Görselin boyu; verilmezse m.",
        },
      },
      shape: {
        type: "string",
        enum: ["circle", "rounded"],
        description: {
          en: "circle (the default) or rounded square.",
          tr: "circle (varsayılan) ya da yuvarlatılmış kare.",
        },
      },
      showName: {
        type: "boolean",
        description: {
          en: "Shows the name (and detail) beside the picture, which then is decorative.",
          tr: "Adı (ve detail'i) görselin yanında gösterir; görsel o zaman süslemedir.",
        },
      },
      detail: {
        type: "string",
        maxLength: 80,
        description: {
          en: "A role shown under the name, such as Head of design; with showName only.",
          tr: "Adın altında görünen bir rol, ör. Tasarım lideri; yalnızca showName ile.",
        },
      },
    },
    ["name"],
  ),
  children: "none",
  example: { props: { name: "Ada Lovelace", detail: "Founder", showName: true, size: "l" } },
  since: "1.2",
  stability: "experimental",
  intent: {
    job: "show",
    needs: ["show a person's photo or initials by their name"],
    not: "a logo or any other picture → Image",
    cues: ["avatar", "profile picture", "author photo", "team member", "headshot"],
  },
  docs: {
    summary: "A person's photo or server-chosen initials, with their name and role when asked.",
    tier: "extended",
    dont: ["Don't use it for logos or product pictures → Image"],
    a11y: "With showName the picture is decorative (empty alt, hidden initials); without it the image's alt, or the initials' role=img label, is the name.",
    noJs: "Complete: the photo or the initials are chosen on the server; no error handler swaps them.",
  },
  slot: "avatar",
  parts: {
    root: { tag: "span" },
    image: { tag: "img" },
    fallback: { tag: "span" },
    name: { tag: "span" },
    detail: { tag: "span" },
  },
});
