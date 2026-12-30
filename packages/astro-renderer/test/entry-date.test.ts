/** #1021: an article's day is the site's, whatever zone the machine that renders it is in. */
import type { ContentEntry, Site, SurfaceSection } from "@cloudhal/core-contracts";
import { afterEach, describe, expect, it } from "vitest";
import { entryDay } from "../src/dates.ts";
import { formatEntryDate } from "../src/kit.ts";
import { renderEntryArticle } from "../src/markdown.ts";
import { renderEntryPreview, renderSectionHtml } from "../src/preview.ts";
import { loadSurfaceSources, renderSurface } from "../src/surfaces.ts";

/** Late on November 24 in UTC, already the 25th in Istanbul, still the 24th in New York. */
const AT = "2026-11-24T22:01:54.334Z";
const MACHINES = ["UTC", "Europe/Istanbul", "America/Los_Angeles"];
const machine = process.env.TZ;

/** What `render` gives on machines in different zones. */
const everywhere = (render: () => string) =>
  new Set(
    MACHINES.map((zone) => {
      process.env.TZ = zone;
      return render();
    }),
  );

afterEach(() => {
  if (machine === undefined) delete process.env.TZ;
  else process.env.TZ = machine;
});

const entry = {
  id: "entry_AAAAAAAAAAAAAAAAAAAA",
  title: "Late",
  slug: "late",
  collection: "posts",
  status: "published",
  locale: "en",
  body: { format: "markdown", value: "Text." },
  author: { kind: "human", id: "user_1", name: "Ada" },
  createdAt: AT,
  updatedAt: AT,
  publishedAt: AT,
} as unknown as ContentEntry;
const site = {
  id: "site_AAAAAAAAAAAAAAAAAAAA",
  name: "Site",
  slug: "site",
  defaultLocale: "en",
  locales: ["en"],
  timeZone: "Europe/Istanbul",
} as unknown as Site;

describe("formatEntryDate", () => {
  it("shows the day in the site's zone, and in UTC without one", () => {
    expect(everywhere(() => new Date(AT).toLocaleDateString("en")).size).toBe(2); // the zones differ
    for (const [zone, day] of [
      ["Europe/Istanbul", "November 25, 2026"],
      ["America/New_York", "November 24, 2026"],
      [undefined, "November 24, 2026"],
    ] as const)
      expect([...everywhere(() => formatEntryDate(AT, "en", zone))]).toEqual([day]);
    expect(formatEntryDate(AT, "tr", "Europe/Istanbul")).toBe("25 Kasım 2026");
  });

  it("keeps a day without a time, and survives an unknown zone or no date", () => {
    expect(formatEntryDate("2026-11-25", "en", "America/New_York")).toBe("November 25, 2026");
    expect(formatEntryDate(AT, "en", "Mars/Olympus")).toBe("November 24, 2026");
    expect(formatEntryDate("soon", "en", "UTC")).toBe("");
  });
});

describe("what draws it", () => {
  it("the article's header, live and in a preview", () => {
    const live = everywhere(() =>
      renderEntryArticle(entry, "en", { locale: "en", timeZone: site.timeZone }),
    );
    expect([...live]).toEqual([expect.stringContaining(">November 25, 2026</time>")]);
    const preview = everywhere(() => renderEntryPreview(site, entry).html);
    expect([...preview]).toEqual([expect.stringContaining(">November 25, 2026</time>")]);
  });
});

describe("a surface's entry card (#1022)", () => {
  const section = {
    kind: "surface",
    id: "sec_surface0001",
    catalog: "blog@1",
    data: { latest: { $source: "entries", query: { collection: "posts", limit: 3 } } },
    components: [
      {
        id: "root",
        component: "Text",
        props: {
          text: {
            call: "formatDate",
            args: { value: { path: "/latest/0/published" }, style: "long" },
          },
        },
      },
    ],
  } as unknown as SurfaceSection;

  it("carries the day in the site's zone", () => {
    for (const [zone, day] of [
      ["Europe/Istanbul", "2026-11-25"],
      ["America/New_York", "2026-11-24"],
      ["Mars/Olympus", "2026-11-24"],
      [undefined, "2026-11-24"],
    ] as const)
      expect([...everywhere(() => entryDay(AT, zone))]).toEqual([day]);
    expect(entryDay("2026-11-25", "America/New_York")).toBe("2026-11-25");
    expect(entryDay("some time later", "UTC")).toBe("some time later");
  });

  it("shows the article's day, on the site and in a preview", async () => {
    const all = await loadSurfaceSources(
      {
        site: async () => site,
        entries: async () => [entry],
        entriesByFilter: async () => [entry],
      },
      [section],
    );
    const sources = all[section.id];
    expect(sources?.latest?.[0]?.published).toBe("2026-11-25");
    const day = formatEntryDate(AT, "en", site.timeZone);
    expect(renderSurface(section, { sources, media: { locale: "en" } })).toContain(day);
    const media = { locale: "en", permalinks: site, timeZone: "Europe/Istanbul" };
    expect(renderSectionHtml(section, { posts: [entry] }, media)).toContain(day);
  });
});
